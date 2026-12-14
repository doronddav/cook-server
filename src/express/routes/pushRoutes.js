const express = require("express");
const pushController = require("../controllers/pushController");

const router = express.Router();

router.get("/public-key", pushController.publicKey);
router.post("/subscribe", pushController.subscribe);
router.post("/unsubscribe", pushController.unsubscribe);
router.post("/weekly", pushController.weekly);
router.post("/test", pushController.test);

module.exports = router;
