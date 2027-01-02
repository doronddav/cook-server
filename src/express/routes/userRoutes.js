const express = require("express");
const { optionalClerk, requireSignIn } = require("../auth");
const userController = require("../controllers/userController");

const router = express.Router();

// Every /users route needs a signed-in user.
router.use(optionalClerk, requireSignIn);

router.route("/me").get(userController.getMe).put(userController.updateMe);
router.get("/search", userController.search);
router.post("/me/linked", userController.addLinked);
router.delete("/me/linked/:userId", userController.removeLinked);

module.exports = router;
