const mongoose = require("mongoose");

// A group of users who share recipes. Admins are also members.
const groupSchema = mongoose.Schema(
	{
		name: { type: String, required: true, trim: true, maxlength: 60 },
		admins: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
		members: [{ type: mongoose.Schema.Types.ObjectId, ref: "User", index: true }],
	},
	{ timestamps: true },
);

module.exports = mongoose.model("Group", groupSchema);
