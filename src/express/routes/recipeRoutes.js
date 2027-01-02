const express = require("express");
const recipeController = require("../controllers/recipeController");
const importController = require("../controllers/importController");
const { optionalClerk } = require("../auth");

const router = express.Router();

// Signed in or not: the recipe lists depend on who asks.
router.use(optionalClerk);

router.route("/import").post(importController.importRecipe);
router.route("/explore").get(recipeController.explore);
router.route("/getRecipeById/:id").get(recipeController.getRecipeById);
router.route("/:id").put(recipeController.updateRecipe);

router
	.route("/")
	.post(recipeController.addRecipeWithImage)
	.get(recipeController.getAllRecipes);

module.exports = router;
