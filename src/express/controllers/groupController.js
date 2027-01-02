const Group = require("../../mongoose/groupModel");
const User = require("../../mongoose/userModel");
const Recipe = require("../../mongoose/recipeModel");
const { currentUser } = require("../auth");
const { sameId } = require("../access");

const MEMBER_FIELDS = "firstName lastName username email imageUrl";

const fail = (res, code, message) => res.status(code).json({ status: "fail", message });

const has = (list, id) => list.some((x) => sameId(x._id || x, id));

// What the app gets for one group: members, who is admin, and my role.
const view = async (groupId, me) => {
	const g = await Group.findById(groupId).populate("members", MEMBER_FIELDS).lean();
	return {
		...g,
		admins: g.admins.map(String),
		isAdmin: has(g.admins, me._id),
		me: String(me._id),
	};
};

const send = async (res, groupId, me) =>
	res.json({ status: "success", data: { group: await view(groupId, me) } });

// Loads the group for the signed-in user; 404 unless they are a member,
// 403 when the action needs an admin and they aren't one.
const load = async (req, res, { admin = false } = {}) => {
	const me = await currentUser(req);
	const group = await Group.findById(req.params.id).catch(() => null);
	if (!group || !has(group.members, me._id)) {
		fail(res, 404, "Group not found");
		return {};
	}
	if (admin && !has(group.admins, me._id)) {
		fail(res, 403, "Only a group admin can do this");
		return {};
	}
	return { me, group };
};

const wrap = (fn) => async (req, res) => {
	try {
		await fn(req, res);
	} catch (err) {
		console.error("Error:", err);
		if (!res.headersSent) res.status(500).json({ status: "error", message: "Internal server error" });
	}
};

// A member who leaves or is removed stops sharing their recipes with the group.
const unshareMembersRecipes = (groupId, userId) =>
	Recipe.updateMany({ owner: userId }, { $pull: { sharedGroups: groupId } });

exports.listMine = wrap(async (req, res) => {
	const me = await currentUser(req);
	const groups = await Group.find({ members: me._id }).sort({ name: 1 }).lean();
	res.json({
		status: "success",
		data: {
			groups: groups.map((g) => ({
				_id: g._id,
				name: g.name,
				memberCount: g.members.length,
				isAdmin: has(g.admins, me._id),
			})),
		},
	});
});

exports.create = wrap(async (req, res) => {
	const me = await currentUser(req);
	const name = String(req.body.name || "").trim().slice(0, 60);
	if (!name) return fail(res, 400, "Give the group a name");
	const group = await Group.create({ name, admins: [me._id], members: [me._id] });
	res.status(201);
	await send(res, group._id, me);
});

exports.get = wrap(async (req, res) => {
	const { me, group } = await load(req, res);
	if (group) await send(res, group._id, me);
});

exports.rename = wrap(async (req, res) => {
	const { me, group } = await load(req, res, { admin: true });
	if (!group) return;
	const name = String(req.body.name || "").trim().slice(0, 60);
	if (!name) return fail(res, 400, "Give the group a name");
	group.name = name;
	await group.save();
	await send(res, group._id, me);
});

exports.remove = wrap(async (req, res) => {
	const { group } = await load(req, res, { admin: true });
	if (!group) return;
	await Recipe.updateMany({ sharedGroups: group._id }, { $pull: { sharedGroups: group._id } });
	await group.deleteOne();
	res.json({ status: "success", data: null });
});

exports.addMember = wrap(async (req, res) => {
	const { me, group } = await load(req, res, { admin: true });
	if (!group) return;
	const user = await User.findById(req.body.userId).catch(() => null);
	if (!user) return fail(res, 404, "User not found");
	await Group.updateOne({ _id: group._id }, { $addToSet: { members: user._id } });
	await send(res, group._id, me);
});

// An admin removes a member, or a member removes themselves (leaves).
exports.removeMember = wrap(async (req, res) => {
	const { me, group } = await load(req, res);
	if (!group) return;
	const target = req.params.userId;
	const self = sameId(target, me._id);
	if (!self && !has(group.admins, me._id)) return fail(res, 403, "Only a group admin can do this");
	const remainingAdmins = group.admins.filter((a) => !sameId(a, target));
	if (has(group.admins, target) && remainingAdmins.length === 0 && group.members.length > 1)
		return fail(res, 400, "Make another member an admin first");
	await Group.updateOne({ _id: group._id }, { $pull: { members: target, admins: target } });
	await unshareMembersRecipes(group._id, target);
	// The last member left: the group is gone.
	if (group.members.length === 1 && self) {
		await Recipe.updateMany({ sharedGroups: group._id }, { $pull: { sharedGroups: group._id } });
		await Group.deleteOne({ _id: group._id });
		return res.json({ status: "success", data: null });
	}
	if (self) return res.json({ status: "success", data: null });
	await send(res, group._id, me);
});

exports.addAdmin = wrap(async (req, res) => {
	const { me, group } = await load(req, res, { admin: true });
	if (!group) return;
	if (!has(group.members, req.params.userId)) return fail(res, 400, "Add them to the group first");
	await Group.updateOne({ _id: group._id }, { $addToSet: { admins: req.params.userId } });
	await send(res, group._id, me);
});

exports.removeAdmin = wrap(async (req, res) => {
	const { me, group } = await load(req, res, { admin: true });
	if (!group) return;
	if (group.admins.filter((a) => !sameId(a, req.params.userId)).length === 0)
		return fail(res, 400, "A group needs at least one admin");
	await Group.updateOne({ _id: group._id }, { $pull: { admins: req.params.userId } });
	await send(res, group._id, me);
});
