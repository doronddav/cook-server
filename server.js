require("dotenv").config();
//  require('./express/expressServer')
 require('./src/mongoose/connectToDB.js')

 const express = require("express");
const recipeRouter = require("./src/express/routes/recipeRoutes.js");
const pushRouter = require("./src/express/routes/pushRoutes.js");
const { startWeeklyTimer } = require("./src/express/controllers/pushController.js");
const cors = require("cors");

const server = express();
const port = process.env.PORT || 3000;

server.use(cors());

server.use(express.json({ limit: "12mb" }));
server.use("/recipes", recipeRouter);
server.use("/push", pushRouter);
startWeeklyTimer();
// server.get("/", recipeRouter);

server.listen(port, () => console.log(`server is listening on port ${port}`));

module.exports = server;


