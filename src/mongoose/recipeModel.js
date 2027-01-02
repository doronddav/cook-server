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
	// Whether the recipe is shared with other users (for the future social feed)
	isGlobalRecipy: {
		type: Boolean,
		default: false,
	},
	description: {
		type: String,
	},
});

const recipeModel = mongoose.model("Recipe", recipeSchema); 

module.exports = recipeModel;
