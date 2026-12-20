const express = require("express");
const { clerkMiddleware, getAuth } = require("@clerk/express");
const userController = require("../controllers/userController");

const router = express.Router();

// Clerk only guards the /users routes, so recipes keep working as before.
router.use(clerkMiddleware());
router.use((req, res, next) => {
	if (!getAuth(req).userId)
		return res.status(401).json({ status: "fail", message: "Sign in first" });
	next();
});

router.route("/me").get(userController.getMe).put(userController.updateMe);
router.get("/search", userController.search);
router.post("/me/linked", userController.addLinked);
router.delete("/me/linked/:userId", userController.removeLinked);

module.exports = router;
