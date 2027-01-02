const Group = require("../mongoose/groupModel");

// Ids of the groups the user is a member of.
exports.myGroupIds = async (me) =>
	me ? (await Group.find({ members: me._id }).select("_id")).map((g) => g._id) : [];

// Home page: my recipes, recipes shared with my groups, and old recipes
// that have no owner yet. Signed out: only the old recipes.
exports.homeFilter = (me, groupIds) =>
	me
		? { $or: [{ owner: null }, { owner: me._id }, { sharedGroups: { $in: groupIds } }] }
		: { owner: null };

const sameId = (a, b) => a && b && String(a) === String(b);

exports.canSee = (recipe, me, groupIds) =>
	!recipe.owner ||
	recipe.isGlobalRecipy === true ||
	(me && sameId(recipe.owner._id || recipe.owner, me._id)) ||
	(recipe.sharedGroups || []).some((g) => groupIds.some((id) => sameId(id, g._id || g)));

// Old recipes (no owner) can be edited by any signed-in user, as before.
exports.canEdit = (recipe, me) =>
	Boolean(me) && (!recipe.owner || sameId(recipe.owner._id || recipe.owner, me._id));

// Keep only groups the user belongs to. undefined means "all my groups".
exports.pickGroups = (requested, groupIds) => {
	if (!Array.isArray(requested)) return groupIds;
	return groupIds.filter((id) => requested.some((r) => sameId(r, id)));
};

exports.sameId = sameId;
