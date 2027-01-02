// Turns a recipe photo or a recipe web page into the app's recipe structure
// using Google Gemini (free tier). Requires GEMINI_API_KEY in the environment.

// Tried in order; the next one is used if a model is missing, overloaded, over quota or slow.
// A fast Lite model comes second, so a slow first model costs little.
// Different model generations are listed on purpose: they rarely are all overloaded at once.
const GEMINI_MODELS = [
	process.env.GEMINI_MODEL,
	"gemini-flash-latest",
	"gemini-flash-lite-latest",
	"gemini-3.6-flash",
	"gemini-3.1-flash-lite",
	"gemini-3.5-flash-lite",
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
					optional: { type: "BOOLEAN" },
				},
				required: ["amount", "unit", "ing", "optional"],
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
  * optional: true when the recipe lets the cook choose whether to use the ingredient, for example "אופציונלי", "לא חובה", "רשות", "אפשר להוסיף", "optional", "if desired", or an ingredient listed under such a heading. Otherwise false. "לפי הטעם" / "to taste", a missing amount, or being a garnish do not by themselves make an ingredient optional. When true, leave the word "אופציונלי" (or similar) out of ing.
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

// Per-attempt and overall limits. A healthy model answers in well under 25 seconds.
const ATTEMPT_TIMEOUT_MS = 25000;
const TOTAL_TIMEOUT_MS = 100000;
// Overload (5xx) is usually brief: when every model fails, wait and go over the overloaded ones again.
const RETRY_WAITS_MS = [3000, 8000];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isTimeout = (err) => err && (err.name === "TimeoutError" || err.name === "AbortError");

// Reading a recipe needs no long reasoning, and thinking made photo imports take over a minute,
// so each model gets the lowest setting it accepts. Gemini 2.5 takes a budget (0 = off); newer
// models take a level, where "minimal" is an error on some full Flash models.
const lowestThinking = (model) => {
	if (/2\.5/.test(model)) return { thinkingBudget: 0 };
	return { thinkingLevel: /lite/.test(model) ? "minimal" : "low" };
};

const callGemini = async (model, key, parts, { tuned = true, timeoutMs = ATTEMPT_TIMEOUT_MS } = {}) => {
	const res = await fetch(GEMINI_URL(model), {
		method: "POST",
		headers: { "Content-Type": "application/json", "x-goog-api-key": key },
		body: JSON.stringify({
			systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
			contents: [{ role: "user", parts }],
			generationConfig: {
				responseMimeType: "application/json",
				responseSchema: RECIPE_SCHEMA,
				...(tuned ? { temperature: 0.2, thinkingConfig: lowestThinking(model) } : {}),
			},
		}),
		signal: AbortSignal.timeout(timeoutMs),
	});
	const data = await res.json().catch(() => ({}));
	return { res, data };
};

const isBadKey = (status, message) => status === 400 && /API key/i.test(message || "");

const geminiError = ({ timedOut, status, message = "" }) => {
	const fail = (msg, httpStatus) => Object.assign(new Error(msg), { status: httpStatus });
	if (timedOut) return fail("שירות הבינה המלאכותית לא הגיב בזמן, נסו שוב בעוד רגע", 504);
	if (status >= 500) return fail("שירות הבינה המלאכותית עמוס כרגע, נסו שוב בעוד כמה דקות", 503);
	let msg = "שירות הבינה המלאכותית החזיר שגיאה";
	if (status === 429) msg = "חרגנו ממכסת השימוש החינמית, נסו שוב בעוד דקה";
	else if (isBadKey(status, message)) msg = "מפתח ה-API של Gemini אינו תקין";
	else if (status === 403) msg = "מפתח ה-API של Gemini חסום או ללא הרשאה";
	return fail(msg + (message ? ` (${status}: ${message.slice(0, 200)})` : ` (${status})`), 502);
};

const askGemini = async (parts) => {
	const key = process.env.GEMINI_API_KEY;
	if (!key) {
		throw Object.assign(new Error("חסר GEMINI_API_KEY בשרת"), { status: 500 });
	}
	let data;
	let failure; // the last failure worth reporting: { status, message } or { timedOut: true }
	let models = GEMINI_MODELS;
	const deadline = Date.now() + TOTAL_TIMEOUT_MS;

	for (let round = 0; !data && models.length; round++) {
		if (round > 0) {
			const wait = RETRY_WAITS_MS[round - 1];
			if (wait === undefined || deadline - Date.now() < wait + 5000) break;
			await sleep(wait);
		}
		const overloaded = [];
		for (const model of models) {
			const left = deadline - Date.now();
			if (left < 5000) break;
			const timeoutMs = Math.min(ATTEMPT_TIMEOUT_MS, left);
			let reply;
			try {
				reply = await callGemini(model, key, parts, { timeoutMs });
				// A model may reject our settings with a vague "invalid argument": ask it again with its defaults
				if (reply.res.status === 400 && !isBadKey(400, reply.data?.error?.message)) {
					console.error(`Gemini rejected the settings (${model}):`, JSON.stringify(reply.data).slice(0, 800));
					const rest = Math.max(1000, Math.min(ATTEMPT_TIMEOUT_MS, deadline - Date.now()));
					reply = await callGemini(model, key, parts, { tuned: false, timeoutMs: rest });
				}
			} catch (err) {
				if (!isTimeout(err)) throw err;
				console.error(`Gemini timeout (${model}) after ${timeoutMs}ms`);
				failure = { timedOut: true };
				continue; // slow model: try the next one
			}
			if (reply.res.ok) {
				data = reply.data;
				break;
			}
			const { status } = reply.res;
			console.error(`Gemini error (${model}):`, status, JSON.stringify(reply.data).slice(0, 800));
			const message = reply.data?.error?.message || "";
			// A model that is missing or rejects the request says nothing about the others, so it must not hide their failure
			if ((status !== 404 && status !== 400) || !failure || isBadKey(status, message)) failure = { status, message };
			if (status >= 500) overloaded.push(model);
			// 400 = this model rejects the request, 404 = model not available, 429 = quota, which is
			// counted per model: try the next model. Anything else (bad key) would fail the same way everywhere.
			else if (![400, 404, 429].includes(status) || isBadKey(status, message)) throw geminiError(failure);
		}
		models = overloaded;
	}
	if (!data) throw geminiError(failure);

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
			optional: i.optional === true,
		}))
		.filter((i) => i.ing),
	method: (Array.isArray(r.method) ? r.method : []).map((s) => String(s).trim()).filter(Boolean),
});

const MAX_IMAGES = 2; // e.g. a recipe that spans two pages

// POST /recipes/import  body: { url } or { images: [<base64>, ...] } (up to MAX_IMAGES).
// { image: <base64>, mimeType } still works for app versions that send a single photo.
exports.importRecipe = async (req, res) => {
	try {
		const { url, image, mimeType } = req.body || {};
		const images = Array.isArray(req.body?.images) ? req.body.images : image ? [image] : [];
		let parts;
		let img = "";

		if (images.length > MAX_IMAGES) {
			return res.status(400).json({ status: "fail", message: `אפשר לשלוח עד ${MAX_IMAGES} תמונות` });
		}
		if (images.length) {
			parts = images.map((item) => {
				const [, type, data] = String(item).match(/^(?:data:([^;]+);base64,)?([\s\S]*)$/);
				return { inlineData: { mimeType: type || mimeType || "image/jpeg", data } };
			});
			parts.push({
				text:
					images.length === 1
						? "Extract the recipe shown in this image."
						: "These images show parts of one recipe (for example two pages), in any order. Combine them into a single recipe, without repeating ingredients or steps that appear in both.",
			});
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
