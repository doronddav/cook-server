const express = require("express");
const { optionalClerk, requireSignIn } = require("../auth");
const groupController = require("../controllers/groupController");

const router = express.Router();

// Every /groups route needs a signed-in user.
router.use(optionalClerk, requireSignIn);

router.route("/").get(groupController.listMine).post(groupController.create);
router
	.route("/:id")
	.get(groupController.get)
	.put(groupController.rename)
	.delete(groupController.remove);
router.post("/:id/members", groupController.addMember);
router.delete("/:id/members/:userId", groupController.removeMember);
router.post("/:id/admins/:userId", groupController.addAdmin);
router.delete("/:id/admins/:userId", groupController.removeAdmin);

module.exports = router;
