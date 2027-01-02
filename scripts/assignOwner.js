// One-time: give every recipe that has no owner yet to one user.
//
//   MONGO_URI="mongodb+srv://..." node scripts/assignOwner.js you@example.com
//
// The user must have signed in to the app at least once, and should create
// their groups first. The recipes get the same defaults as a new recipe:
// open to everyone and shared with all of that user's groups. Add --dry-run
// to see how many recipes would change without changing them.
require("dotenv").config();
const mongoose = require("mongoose");
const User = require("../src/mongoose/userModel");
const Recipe = require("../src/mongoose/recipeModel");
const Group = require("../src/mongoose/groupModel");

(async () => {
	const email = process.argv[2];
	const dryRun = process.argv.includes("--dry-run");
	if (!email || !process.env.MONGO_URI) {
		console.log("Usage: MONGO_URI=... node scripts/assignOwner.js <email> [--dry-run]");
		process.exit(1);
	}
	await mongoose.connect(process.env.MONGO_URI);
	const user = await User.findOne({ email: new RegExp(`^${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") });
	if (!user) {
		console.log(`No user with email ${email}. Sign in to the app once, then run this again.`);
		process.exit(1);
	}
	const unowned = { $or: [{ owner: null }, { owner: { $exists: false } }] };
	const count = await Recipe.countDocuments(unowned);
	if (dryRun) {
		console.log(`${count} recipes would be given to ${user.email}.`);
	} else {
		const groups = await Group.find({ members: user._id }).select("_id");
		const { modifiedCount } = await Recipe.updateMany(unowned, {
			$set: { owner: user._id, isGlobalRecipy: true, sharedGroups: groups.map((g) => g._id) },
		});
		console.log(`${modifiedCount} recipes now belong to ${user.email}.`);
	}
	await mongoose.disconnect();
})().catch((err) => {
	console.error(err);
	process.exit(1);
});
