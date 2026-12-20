// Turns a recipe photo or a recipe web page into the app's recipe structure
// using Google Gemini (free tier). Requires GEMINI_API_KEY in the environment.

// Tried in order; the next one is used if a model is not found or overloaded.
const GEMINI_MODELS = [
	process.env.GEMINI_MODEL,
	"gemini-flash-latest",
	"gemini-2.5-flash",
	"gemini-flash-lite-latest",
].filter((m, i, list) => m && list.indexOf(m) === i);
const GEMINI_URL = (model) =>
	`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

const CATEGORIES = [
	"pizza", "pasta", "bread", "deserts", "meat", "soup", "asian", "salad",
	"fish", "chicken", "breakfast", "vegan", "mexican", "cakes", "drinks", "baby",
];

const RECIPE_SCHEMA = {
	type: "OBJECT",
	properties: {
		recipeName: { type: "STRING" },
		description: { type: "STRING" },
		category: { type: "STRING", enum: [...CATEGORIES, "other"] },
		ingredients: {
			type: "ARRAY",
			items: {
				type: "OBJECT",
				properties: {
					amount: { type: "NUMBER" },
					unit: { type: "STRING", enum: ["unit", "cup", "tbsp", "tsp", "g", "ml"] },
					ing: { type: "STRING" },
				},
				required: ["amount", "unit", "ing"],
			},
		},
		method: { type: "ARRAY", items: { type: "STRING" } },
	},
	required: ["recipeName", "description", "category", "ingredients", "method"],
};

const INSTRUCTIONS = `You extract a cooking recipe and return it as JSON.
Write every text field in Hebrew (translate if the source is in another language).
- recipeName: the dish name.
- description: one or two short sentences about the dish.
- category: the best match from the allowed list, or "other" if none fits.
- ingredients: one item per ingredient.
  * unit: "cup" (כוס), "tbsp" (כף), "tsp" (כפית), "g" (גרם; convert kg to grams), "ml" (מ"ל; convert liters to ml), or "unit" for pieces / anything else.
  * amount: a number (use decimals for fractions: ½ = 0.5, ¼ = 0.25, ⅓ = 0.333). Use 0 when no amount is given ("salt to taste").
  * ing: the ingredient name only, plus any note such as "קצוץ דק" or "לפי הטעם". Do not repeat the amount or unit here.
- method: the preparation steps in order, one step per array item, without numbering.
If the input contains no recipe at all, return recipeName "" and empty arrays.`;

// --- page fetching -------------------------------------------------------

const stripHtml = (html) =>
	html
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
		.replace(/<(br|\/p|\/li|\/h\d|\/div)>/gi, "\n")
		.replace(/<[^>]+>/g, " ")
		.replace(/&nbsp;/g, " ")
		.replace(/&amp;/g, "&")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/[ \t]+/g, " ")
		.replace(/\n\s*\n+/g, "\n")
		.trim();

// Most recipe sites embed a schema.org "Recipe" object; it is far cleaner than the page text.
const findJsonLdRecipe = (html) => {
	const blocks = html.match(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi) || [];
	const isRecipe = (node) => {
		const t = node && node["@type"];
		return t === "Recipe" || (Array.isArray(t) && t.includes("Recipe"));
	};
	const search = (node) => {
		if (!node || typeof node !== "object") return null;
		if (isRecipe(node)) return node;
		const children = Array.isArray(node) ? node : node["@graph"] || [];
		for (const child of children) {
			const found = search(child);
			if (found) return found;
		}
		return null;
	};
	for (const block of blocks) {
		try {
			const json = JSON.parse(block.replace(/^<script[^>]*>|<\/script>$/gi, "").trim());
			const recipe = search(json);
			if (recipe) return recipe;
		} catch {
			/* ignore malformed blocks */
		}
	}
	return null;
};

const findOgImage = (html) => {
	const m =
		html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
		html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
	return m ? m[1] : "";
};

const pickImage = (recipe, html) => {
	let img = recipe && recipe.image;
	if (Array.isArray(img)) img = img[0];
	if (img && typeof img === "object") img = img.url;
	return typeof img === "string" ? img : findOgImage(html);
};

const fetchPage = async (url) => {
	let parsed;
	try {
		parsed = new URL(url);
	} catch {
		throw Object.assign(new Error("הקישור אינו תקין"), { status: 400 });
	}
	if (!/^https?:$/.test(parsed.protocol)) {
		throw Object.assign(new Error("הקישור חייב להתחיל ב-http או https"), { status: 400 });
	}
	const res = await fetch(parsed, {
		headers: {
			"User-Agent":
				"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
			"Accept-Language": "he,en;q=0.8",
		},
		redirect: "follow",
		signal: AbortSignal.timeout(15000),
	});
	if (!res.ok) {
		throw Object.assign(new Error(`לא הצלחתי לפתוח את האתר (${res.status})`), { status: 502 });
	}
	return res.text();
};

// --- Gemini --------------------------------------------------------------

// Per-attempt and overall limits. Reading a recipe needs no long reasoning, so thinking is
// turned off: with it on, newer "flash" models often took longer than a minute on a photo.
const ATTEMPT_TIMEOUT_MS = 45000;
const TOTAL_TIMEOUT_MS = 100000;

const isTimeout = (err) => err && (err.name === "TimeoutError" || err.name === "AbortError");

const callGemini = async (model, key, parts, { thinking = false, timeoutMs = ATTEMPT_TIMEOUT_MS } = {}) => {
	const res = await fetch(GEMINI_URL(model), {
		method: "POST",
		headers: { "Content-Type": "application/json", "x-goog-api-key": key },
		body: JSON.stringify({
			systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
			contents: [{ role: "user", parts }],
			generationConfig: {
				temperature: 0.2,
				responseMimeType: "application/json",
				responseSchema: RECIPE_SCHEMA,
				// thinkingBudget 0 = no thinking on 2.5 Flash, minimal thinking on Gemini 3+ Flash
				...(thinking ? {} : { thinkingConfig: { thinkingBudget: 0 } }),
			},
		}),
		signal: AbortSignal.timeout(timeoutMs),
	});
	const data = await res.json().catch(() => ({}));
	return { res, data };
};

const askGemini = async (parts) => {
	const key = process.env.GEMINI_API_KEY;
	if (!key) {
		throw Object.assign(new Error("חסר GEMINI_API_KEY בשרת"), { status: 500 });
	}
	let res;
	let data;
	let timedOut = false;
	const deadline = Date.now() + TOTAL_TIMEOUT_MS;
	for (const model of GEMINI_MODELS) {
		const left = deadline - Date.now();
		if (left < 5000) break;
		const timeoutMs = Math.min(ATTEMPT_TIMEOUT_MS, left);
		try {
			({ res, data } = await callGemini(model, key, parts, { timeoutMs }));
			// A model that rejects the thinking setting: ask it again with its defaults
			if (res.status === 400 && /thinking/i.test(data?.error?.message || "")) {
				({ res, data } = await callGemini(model, key, parts, { thinking: true, timeoutMs }));
			}
		} catch (err) {
			if (!isTimeout(err)) throw err;
			console.error(`Gemini timeout (${model}) after ${timeoutMs}ms`);
			timedOut = true;
			res = undefined;
			continue; // slow model: try the next one
		}
		if (res.ok) break;
		console.error(`Gemini error (${model}):`, res.status, JSON.stringify(data).slice(0, 800));
		// 404 = model not available, 503 = overloaded: try the next model
		if (res.status !== 404 && res.status !== 503) break;
	}
	if (!res) {
		const msg = timedOut ? "שירות הבינה המלאכותית לא הגיב בזמן, נסו שוב בעוד רגע" : "שירות הבינה המלאכותית אינו זמין כרגע";
		throw Object.assign(new Error(msg), { status: 504 });
	}
	if (!res.ok) {
		const detail = data?.error?.message ? ` (${res.status}: ${data.error.message.slice(0, 200)})` : ` (${res.status})`;
		let msg = "שירות הבינה המלאכותית החזיר שגיאה";
		if (res.status === 429) msg = "חרגנו ממכסת השימוש החינמית, נסו שוב בעוד דקה";
		else if (res.status === 400 && /API key/i.test(data?.error?.message || "")) msg = "מפתח ה-API של Gemini אינו תקין";
		else if (res.status === 403) msg = "מפתח ה-API של Gemini חסום או ללא הרשאה";
		throw Object.assign(new Error(msg + detail), { status: 502 });
	}
	const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
	try {
		return JSON.parse(text);
	} catch {
		throw Object.assign(new Error("לא הצלחתי לקרוא את המתכון"), { status: 502 });
	}
};

const clean = (r) => ({
	recipeName: String(r.recipeName || "").trim(),
	description: String(r.description || "").trim(),
	category: CATEGORIES.includes(r.category) ? r.category : "",
	ingredients: (Array.isArray(r.ingredients) ? r.ingredients : [])
		.map((i) => ({
			amount: Number.isFinite(Number(i.amount)) && Number(i.amount) > 0 ? Number(i.amount) : 0,
			unit: ["cup", "tbsp", "tsp", "g", "ml"].includes(i.unit) ? i.unit : "",
			ing: String(i.ing || "").trim(),
		}))
		.filter((i) => i.ing),
	method: (Array.isArray(r.method) ? r.method : []).map((s) => String(s).trim()).filter(Boolean),
});

// POST /recipes/import  body: { url } or { image: <base64>, mimeType }
exports.importRecipe = async (req, res) => {
	try {
		const { url, image, mimeType } = req.body || {};
		let parts;
		let img = "";

		if (image) {
			const data = String(image).replace(/^data:[^;]+;base64,/, "");
			parts = [
				{ inlineData: { mimeType: mimeType || "image/jpeg", data } },
				{ text: "Extract the recipe shown in this image." },
			];
		} else if (url) {
			const html = await fetchPage(url);
			const ld = findJsonLdRecipe(html);
			img = pickImage(ld, html);
			const source = ld ? JSON.stringify(ld) : stripHtml(html).slice(0, 60000);
			parts = [{ text: `Extract the recipe from this web page (${url}):\n\n${source}` }];
		} else {
			return res.status(400).json({ status: "fail", message: "צריך לשלוח תמונה או קישור" });
		}

		const recipe = clean(await askGemini(parts));
		if (!recipe.recipeName && !recipe.ingredients.length) {
			return res.status(422).json({ status: "fail", message: "לא נמצא מתכון בתוכן שנשלח" });
		}
		res.status(200).json({ status: "success", data: { recipe: { ...recipe, img } } });
	} catch (err) {
		console.error("Import error:", err);
		res.status(err.status || 500).json({ status: "error", message: err.message });
	}
};
