const Recipe = require("../../mongoose/recipeModel");
const { currentUser } = require("../auth");
const { myGroupIds, homeFilter, canSee, canEdit, pickGroups, sameId } = require("../access");

const OWNER_FIELDS = "firstName lastName username imageUrl";

// Adds isMine so the app can filter "my recipes" without knowing its user id.
const withIsMine = (recipe, me) => {
	const r = recipe.toObject ? recipe.toObject() : recipe;
	return { ...r, isMine: Boolean(me && r.owner && sameId(r.owner._id || r.owner, me._id)) };
};

const fail = (res, code, message) => res.status(code).json({ status: "fail", message });

const serverError = (res, err) => {
	console.error("Error:", err);
	res.status(500).json({ status: "error", message: "Internal server error" });
};

const cleanIngredients = (list) =>
	(Array.isArray(list) ? list : []).map((ingredient) => {
		const { _id, ...rest } = ingredient;
		return rest;
	});

exports.addRecipeWithImage = async (req, res) => {
	try {
		const me = await currentUser(req);
		if (!me) return fail(res, 401, "Sign in to add a recipe");
		const groupIds = await myGroupIds(me);
		const { recipeName, description, author, ingredients, method, category, img } = req.body;

		// The server numbers recipes: each user sees a different list, so
		// the app can no longer count them.
		const last = await Recipe.findOne({ id: { $ne: null } }).sort({ id: -1 }).select("id");
		const newRecipe = await Recipe.create({
			id: ((last && last.id) || 0) + 1,
			recipeName,
			description,
			author,
			ingredients: cleanIngredients(ingredients),
			method,
			category,
			img: img || "",
			owner: me._id,
			// Defaults: open to everyone and to all my groups.
			isGlobalRecipy: req.body.isGlobalRecipy !== false,
			sharedGroups: pickGroups(req.body.sharedGroups, groupIds),
		});

		res.status(201).json({ status: "success", data: { recipe: withIsMine(newRecipe, me) } });
	} catch (err) {
		console.error("Error:", err);
		res.status(400).json({ status: "fail", message: err.message });
	}
};

// Home page: my recipes + my groups' recipes + old recipes without an owner.
exports.getAllRecipes = async (req, res) => {
	try {
		const me = await currentUser(req);
		const groupIds = await myGroupIds(me);
		const recipes = await Recipe.find(homeFilter(me, groupIds)).populate("owner", OWNER_FIELDS);
		res.status(200).json({
			status: "success",
			data: { recipes: recipes.map((r) => withIsMine(r, me)) },
		});
	} catch (err) {
		serverError(res, err);
	}
};

// Explorer page: every recipe open to everyone.
exports.explore = async (req, res) => {
	try {
		const me = await currentUser(req);
		const recipes = await Recipe.find({ isGlobalRecipy: true })
			.sort({ _id: -1 })
			.populate("owner", OWNER_FIELDS);
		res.status(200).json({
			status: "success",
			data: { recipes: recipes.map((r) => withIsMine(r, me)) },
		});
	} catch (err) {
		serverError(res, err);
	}
};

exports.getRecipeById = async (req, res) => {
	try {
		const me = await currentUser(req);
		const groupIds = await myGroupIds(me);
		const found = await Recipe.find({ id: req.params.id }).populate("owner", OWNER_FIELDS);
		const recipe = found.filter((r) => canSee(r, me, groupIds)).map((r) => withIsMine(r, me));
		if (!recipe.length) return fail(res, 404, "Recipe not found");
		res.status(200).json({ status: "success", data: { recipe } });
	} catch (err) {
		serverError(res, err);
	}
};

exports.updateRecipe = async (req, res) => {
	try {
		const me = await currentUser(req);
		const existingRecipe = await Recipe.findOne({ id: req.params.id });
		if (!existingRecipe) return fail(res, 404, "Recipe not found");
		if (!canEdit(existingRecipe, me))
			return fail(res, me ? 403 : 401, "Only the recipe's owner can edit it");

		const updatedData = req.body;
		const editedRecipe = {
			recipeName: updatedData.recipeName,
			img: updatedData.img,
			description: updatedData.description,
			author: updatedData.author,
			ingredients: cleanIngredients(updatedData.ingredients),
			method: updatedData.method,
		};
		if (updatedData.category !== undefined) editedRecipe.category = updatedData.category;
		if (updatedData.isGlobalRecipy !== undefined)
			editedRecipe.isGlobalRecipy = updatedData.isGlobalRecipy === true;
		if (Array.isArray(updatedData.sharedGroups))
			editedRecipe.sharedGroups = pickGroups(updatedData.sharedGroups, await myGroupIds(me));

		const saved = await Recipe.findByIdAndUpdate(existingRecipe._id, editedRecipe, {
			new: true,
		}).populate("owner", OWNER_FIELDS);
		res.status(200).json({ status: "success", data: { recipe: withIsMine(saved, me) } });
	} catch (err) {
		serverError(res, err);
	}
};
