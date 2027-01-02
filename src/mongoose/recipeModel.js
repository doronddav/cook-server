const mongoose = require("mongoose");


const recipeSchema = mongoose.Schema({
	id: {
		type: Number,
		required: false,
	},
	recipeName: {
		type: String,
		required: [true, "Must have a Name"],
		
	},
	img: {
		type: String,
		required: false,
	},
	description: {
		type: String,
	},
	author: {
		type: String,
	},
	ingredients: [
		{
			type: {
				amount: {
					type: Number,
					required: false,
				},
				unit: {
					type: String,
					required: false,
				},
				ing: {
					type: String,
					required: false,
				},
				// The cook may leave this ingredient out
				optional: {
					type: Boolean,
					default: false,
				},
			},
			required: false,
		},
	],
	method: {
		type: [String],
		required: false,
	},
	category: {
		type: String,
	},
	// Who added the recipe. Every new recipe has one; recipes from before
	// users existed have none (null) until they are assigned.
	owner: {
		type: mongoose.Schema.Types.ObjectId,
		ref: "User",
		default: null,
		index: true,
	},
	// Open to everyone: shown on the Explorer page.
	isGlobalRecipy: {
		type: Boolean,
		default: false,
	},
	// Groups that see the recipe on their home page. Personal = not global
	// and no groups.
	sharedGroups: [{ type: mongoose.Schema.Types.ObjectId, ref: "Group", index: true }],
	description: {
		type: String,
	},
});

const recipeModel = mongoose.model("Recipe", recipeSchema); 

module.exports = recipeModel;
