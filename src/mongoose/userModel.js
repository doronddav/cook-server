const mongoose = require("mongoose");

// One row per Clerk user. Clerk keeps the login (email, password, social
// sign-in); this table keeps what the app needs about the person, keyed
// by the Clerk user id.
const userSchema = mongoose.Schema(
	{
		clerkId: { type: String, required: true, unique: true, index: true },
		email: { type: String, default: "" },
		firstName: { type: String, default: "" },
		lastName: { type: String, default: "" },
		username: { type: String, default: "" },
		imageUrl: { type: String, default: "" },
		// Other users this user linked to their account (family, friends).
		linkedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
	},
	{ timestamps: true },
);

module.exports = mongoose.model("User", userSchema);
