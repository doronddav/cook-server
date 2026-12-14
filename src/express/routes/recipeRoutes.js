const express = require("express");
const recipeController = require("../controllers/recipeController");
const importController = require("../controllers/importController");

const router = express.Router();

router.route("/import").post(importController.importRecipe);
router.route("/getRecipeById/:id").get(recipeController.getRecipeById);
router.route("/:id").put(recipeController.updateRecipe);

router
	.route("/")
	.post(recipeController.addRecipeWithImage)
	.get(recipeController.getAllRecipes);

module.exports = router;
