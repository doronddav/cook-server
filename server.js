require("dotenv").config();
//  require('./express/expressServer')
 require('./src/mongoose/connectToDB.js')

 const express = require("express");
const recipeRouter = require("./src/express/routes/recipeRoutes.js");
const pushRouter = require("./src/express/routes/pushRoutes.js");
const userRouter = require("./src/express/routes/userRoutes.js");
const groupRouter = require("./src/express/routes/groupRoutes.js");
const userController = require("./src/express/controllers/userController.js");
const { startWeeklyTimer } = require("./src/express/controllers/pushController.js");
const cors = require("cors");

const server = express();
const port = process.env.PORT || 3000;

server.use(cors());

// Clerk webhooks need the raw body to check the signature, so this route
// comes before the JSON parser.
server.post(
	"/webhooks/clerk",
	express.raw({ type: "application/json" }),
	userController.webhook,
);

server.use(express.json({ limit: "12mb" }));
server.use("/recipes", recipeRouter);
server.use("/push", pushRouter);
server.use("/users", userRouter);
server.use("/groups", groupRouter);
startWeeklyTimer();
// server.get("/", recipeRouter);

server.listen(port, () => console.log(`server is listening on port ${port}`));

module.exports = server;


