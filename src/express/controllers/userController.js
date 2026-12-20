const { clerkClient, getAuth } = require("@clerk/express");
const { verifyWebhook } = require("@clerk/express/webhooks");
const User = require("../../mongoose/userModel");

// Fields from our table that are safe to show to other signed-in users.
const PUBLIC_FIELDS = "firstName lastName username email imageUrl";

// Turn a Clerk user (API object or webhook payload) into our table's fields.
const fromClerk = (u) => {
	const emails = u.emailAddresses || u.email_addresses || [];
	const primaryId = u.primaryEmailAddressId || u.primary_email_address_id;
	const primary = emails.find((e) => e.id === primaryId) || emails[0];
	return {
		email: (primary && (primary.emailAddress || primary.email_address)) || "",
		firstName: u.firstName ?? u.first_name ?? "",
		lastName: u.lastName ?? u.last_name ?? "",
		username: u.username || "",
		imageUrl: u.imageUrl || u.image_url || "",
	};
};

const upsertFromClerk = (clerkId, clerkUser) =>
	User.findOneAndUpdate(
		{ clerkId },
		{ $set: fromClerk(clerkUser), $setOnInsert: { clerkId } },
		{ new: true, upsert: true },
	);

// Find the signed-in user's row, creating it from Clerk the first time.
const currentUser = async (req) => {
	const { userId } = getAuth(req);
	const existing = await User.findOne({ clerkId: userId });
	if (existing) return existing;
	return upsertFromClerk(userId, await clerkClient.users.getUser(userId));
};

const withLinked = (user) =>
	User.findById(user._id).populate("linkedUsers", PUBLIC_FIELDS);

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

exports.getMe = async (req, res) => {
	try {
		const user = await currentUser(req);
		res.json({ status: "success", data: { user: await withLinked(user) } });
	} catch (err) {
		console.log(err);
		res.status(500).json({ status: "fail", message: "Could not load user" });
	}
};

// Update the name in Clerk and in our table, so both stay the same.
exports.updateMe = async (req, res) => {
	try {
		const user = await currentUser(req);
		const firstName = String(req.body.firstName ?? user.firstName).trim().slice(0, 60);
		const lastName = String(req.body.lastName ?? user.lastName).trim().slice(0, 60);
		const clerkUser = await clerkClient.users.updateUser(user.clerkId, {
			firstName,
			lastName,
		});
		await upsertFromClerk(user.clerkId, clerkUser);
		res.json({ status: "success", data: { user: await withLinked(user) } });
	} catch (err) {
		console.log(err);
		res.status(400).json({ status: "fail", message: "Could not update user" });
	}
};

// Search users by first name, last name, username or email.
exports.search = async (req, res) => {
	try {
		const me = await currentUser(req);
		const q = String(req.query.q || "").trim().slice(0, 60);
		if (q.length < 2) return res.json({ status: "success", data: { users: [] } });
		const words = q.split(/\s+/).map((w) => new RegExp(escapeRegex(w), "i"));
		// Every word must match one of the fields, so "dana cohen" finds Dana Cohen.
		const users = await User.find({
			_id: { $ne: me._id },
			$and: words.map((re) => ({
				$or: [{ firstName: re }, { lastName: re }, { username: re }, { email: re }],
			})),
		})
			.select(PUBLIC_FIELDS)
			.limit(20);
		res.json({ status: "success", data: { users } });
	} catch (err) {
		console.log(err);
		res.status(500).json({ status: "fail", message: "Search failed" });
	}
};

exports.addLinked = async (req, res) => {
	try {
		const me = await currentUser(req);
		const other = await User.findById(req.body.userId).catch(() => null);
		if (!other) return res.status(404).json({ status: "fail", message: "User not found" });
		if (other._id.equals(me._id))
			return res.status(400).json({ status: "fail", message: "Cannot link yourself" });
		await User.updateOne({ _id: me._id }, { $addToSet: { linkedUsers: other._id } });
		res.json({ status: "success", data: { user: await withLinked(me) } });
	} catch (err) {
		console.log(err);
		res.status(500).json({ status: "fail", message: "Could not link user" });
	}
};

exports.removeLinked = async (req, res) => {
	try {
		const me = await currentUser(req);
		await User.updateOne({ _id: me._id }, { $pull: { linkedUsers: req.params.userId } });
		res.json({ status: "success", data: { user: await withLinked(me) } });
	} catch (err) {
		console.log(err);
		res.status(500).json({ status: "fail", message: "Could not unlink user" });
	}
};

// Clerk calls this when a user signs up, changes details or is deleted,
// so the table stays in step with Clerk even for users who haven't opened
// the app since. Needs CLERK_WEBHOOK_SIGNING_SECRET.
exports.webhook = async (req, res) => {
	let evt;
	try {
		evt = await verifyWebhook(req);
	} catch (err) {
		console.log("Clerk webhook verification failed", err.message);
		return res.status(400).send("Webhook verification failed");
	}
	try {
		const { type, data } = evt;
		if (type === "user.created" || type === "user.updated") {
			await upsertFromClerk(data.id, data);
		} else if (type === "user.deleted" && data.id) {
			const gone = await User.findOneAndDelete({ clerkId: data.id });
			if (gone) await User.updateMany({}, { $pull: { linkedUsers: gone._id } });
		}
		res.send("ok");
	} catch (err) {
		console.log(err);
		res.status(500).send("Webhook handling failed");
	}
};
