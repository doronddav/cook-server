const { clerkClient, clerkMiddleware, getAuth } = require("@clerk/express");
const User = require("../mongoose/userModel");

// Without a Clerk secret key the server still serves recipes, signed out.
const clerkEnabled = Boolean(process.env.CLERK_SECRET_KEY);

// Reads the Clerk session if there is one; never blocks the request.
exports.optionalClerk = clerkEnabled ? clerkMiddleware() : (req, res, next) => next();

const clerkUserId = (req) => (clerkEnabled ? getAuth(req).userId : null);

exports.requireSignIn = (req, res, next) => {
	if (!clerkUserId(req))
		return res.status(401).json({ status: "fail", message: "Sign in first" });
	next();
};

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

// The signed-in user's row, created from Clerk the first time; null if signed out.
const currentUser = async (req) => {
	const clerkId = clerkUserId(req);
	if (!clerkId) return null;
	const existing = await User.findOne({ clerkId });
	if (existing) return existing;
	return upsertFromClerk(clerkId, await clerkClient.users.getUser(clerkId));
};

exports.clerkClient = clerkClient;
exports.upsertFromClerk = upsertFromClerk;
exports.currentUser = currentUser;
