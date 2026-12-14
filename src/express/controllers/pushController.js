// Web push notifications: phones subscribe, and every Thursday at 14:00
// (Israel time) everyone gets the weekly reminder.
//
// Environment: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, CRON_SECRET, and
// optionally VAPID_SUBJECT and PUSH_TITLE / PUSH_BODY / PUSH_URL (see weeklyPayload).

const webpush = require("web-push");
const Recipe = require("../../mongoose/recipeModel");
const { PushSubscription, PushSend } = require("../../mongoose/pushModels");

const TIME_ZONE = "Asia/Jerusalem";
const SEND_DAY = "Thu";
const SEND_HOUR = 14;
// Late triggers (Render waking up, GitHub Actions delays) may still send until this hour.
const LAST_HOUR = 18;

let vapidReady = false;
const ensureVapid = () => {
	if (vapidReady) return true;
	const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
	if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return false;
	webpush.setVapidDetails(
		process.env.VAPID_SUBJECT || "https://cook-server-e5on.onrender.com",
		VAPID_PUBLIC_KEY,
		VAPID_PRIVATE_KEY,
	);
	vapidReady = true;
	return true;
};

/** Current day/hour/date in Israel, whatever timezone the server runs in. */
const israelNow = (date = new Date()) => {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-US", {
			timeZone: TIME_ZONE,
			weekday: "short",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			hourCycle: "h23",
		})
			.formatToParts(date)
			.map((p) => [p.type, p.value]),
	);
	return {
		weekday: parts.weekday,
		hour: Number(parts.hour),
		date: `${parts.year}-${parts.month}-${parts.day}`,
	};
};

const isSendWindow = (now) =>
	now.weekday === SEND_DAY && now.hour >= SEND_HOUR && now.hour < LAST_HOUR;

const pickRecipe = async () => {
	const [recipe] = await Recipe.aggregate([
		{ $match: { recipeName: { $exists: true, $ne: "" } } },
		{ $sample: { size: 1 } },
	]);
	return recipe;
};

// The weekly message. It can be changed in Render (Environment) without a code change:
//   PUSH_TITLE - the bold first line
//   PUSH_BODY  - the text; set it to "random" to suggest a random recipe from the book instead
//   PUSH_URL   - the page opened when tapping the message (default: home page)
const DEFAULT_TITLE = "T.D.N.G 🍳";
const DEFAULT_BODY = "לא לשכוח לבשל לקראת השבוע הבא 🥰";

const weeklyPayload = async () => {
	const title = (process.env.PUSH_TITLE || "").trim() || DEFAULT_TITLE;
	const body = (process.env.PUSH_BODY || "").trim() || DEFAULT_BODY;
	const url = (process.env.PUSH_URL || "").trim() || "/";
	if (body.toLowerCase() !== "random") {
		return { title, body, url, tag: "weekly" };
	}
	const recipe = await pickRecipe();
	if (!recipe) return { title, body: "היכנסו לספר המתכונים שלכם", url: "/", tag: "weekly" };
	return {
		title,
		body: `אולי ${recipe.recipeName}? לחצו לפתיחת המתכון`,
		url: recipe.id ? `/recipe/${recipe.id}` : "/",
		tag: "weekly",
	};
};

/** Sends one payload to every subscriber and drops subscriptions that expired. */
const sendToAll = async (payload) => {
	const subs = await PushSubscription.find().lean();
	const body = JSON.stringify(payload);
	let sent = 0;
	const expired = [];
	await Promise.all(
		subs.map(async (s) => {
			try {
				await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, {
					TTL: 60 * 60 * 6,
				});
				sent += 1;
			} catch (err) {
				if (err.statusCode === 404 || err.statusCode === 410) expired.push(s._id);
				else console.error("Push failed:", err.statusCode, err.body || err.message);
			}
		}),
	);
	if (expired.length) await PushSubscription.deleteMany({ _id: { $in: expired } });
	return { total: subs.length, sent, removed: expired.length };
};

/**
 * Sends the weekly message if it is Thursday 16:00-20:00 in Israel and it was
 * not sent yet today. Safe to call as often as you like.
 */
const maybeSendWeekly = async (now = israelNow()) => {
	if (!ensureVapid()) return { skipped: "VAPID keys are not configured" };
	if (!isSendWindow(now)) return { skipped: `not the send time (${now.weekday} ${now.hour}:00 Israel)` };
	const key = `weekly-${now.date}`;
	try {
		// The unique key makes this atomic: only one caller gets to send.
		await PushSend.create({ key });
	} catch (err) {
		if (err.code === 11000) return { skipped: `already sent (${key})` };
		throw err;
	}
	const result = await sendToAll(await weeklyPayload());
	await PushSend.updateOne({ key }, { sent: result.sent, removed: result.removed });
	console.log("Weekly push", key, result);
	return { key, ...result };
};

const checkSecret = (req) => {
	const secret = process.env.CRON_SECRET;
	return Boolean(secret) && req.get("x-cron-secret") === secret;
};

// --- route handlers ------------------------------------------------------

exports.publicKey = (req, res) => {
	if (!process.env.VAPID_PUBLIC_KEY) {
		return res.status(503).json({ status: "error", message: "ההתראות עוד לא הוגדרו בשרת" });
	}
	res.json({ status: "success", data: { publicKey: process.env.VAPID_PUBLIC_KEY } });
};

exports.subscribe = async (req, res) => {
	try {
		const { endpoint, keys } = req.body || {};
		if (!endpoint || !keys?.p256dh || !keys?.auth) {
			return res.status(400).json({ status: "fail", message: "מנוי לא תקין" });
		}
		await PushSubscription.updateOne(
			{ endpoint },
			{ endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
			{ upsert: true },
		);
		res.status(201).json({ status: "success" });
	} catch (err) {
		console.error("Subscribe error:", err);
		res.status(500).json({ status: "error", message: "ההרשמה להתראות נכשלה" });
	}
};

exports.unsubscribe = async (req, res) => {
	try {
		const { endpoint } = req.body || {};
		if (endpoint) await PushSubscription.deleteOne({ endpoint });
		res.json({ status: "success" });
	} catch (err) {
		console.error("Unsubscribe error:", err);
		res.status(500).json({ status: "error", message: "הביטול נכשל" });
	}
};

// Called by the scheduler (GitHub Actions) on Thursdays.
exports.weekly = async (req, res) => {
	if (!checkSecret(req)) return res.status(401).json({ status: "fail", message: "unauthorized" });
	try {
		res.json({ status: "success", data: await maybeSendWeekly() });
	} catch (err) {
		console.error("Weekly push error:", err);
		res.status(500).json({ status: "error", message: err.message });
	}
};

// Sends a message right now, to check that everything works.
exports.test = async (req, res) => {
	if (!checkSecret(req)) return res.status(401).json({ status: "fail", message: "unauthorized" });
	if (!ensureVapid()) return res.status(503).json({ status: "error", message: "VAPID keys are not configured" });
	try {
		const payload = await weeklyPayload();
		res.json({ status: "success", data: await sendToAll({ ...payload, title: `בדיקה: ${payload.title}` }) });
	} catch (err) {
		console.error("Test push error:", err);
		res.status(500).json({ status: "error", message: err.message });
	}
};

// While the server is awake it also checks by itself every 10 minutes.
exports.startWeeklyTimer = () => {
	setInterval(() => {
		maybeSendWeekly().catch((err) => console.error("Weekly push error:", err));
	}, 10 * 60 * 1000).unref();
};

exports._internals = { israelNow, isSendWindow, maybeSendWeekly, weeklyPayload };
