const mongoose = require("mongoose");

// A browser/phone that agreed to receive notifications.
const pushSubscriptionSchema = mongoose.Schema(
	{
		endpoint: { type: String, required: true, unique: true },
		keys: {
			p256dh: { type: String, required: true },
			auth: { type: String, required: true },
		},
	},
	{ timestamps: true },
);

// One row per weekly send, so the Thursday message goes out only once
// even when several triggers fire.
const pushSendSchema = mongoose.Schema(
	{
		key: { type: String, required: true, unique: true },
		sent: Number,
		removed: Number,
	},
	{ timestamps: true },
);

module.exports = {
	PushSubscription: mongoose.model("PushSubscription", pushSubscriptionSchema),
	PushSend: mongoose.model("PushSend", pushSendSchema),
};
