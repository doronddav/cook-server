const mongoose = require("mongoose");

// The connection string holds the database password, so it lives only in the environment
// (Render > Environment, or a local .env file), never in the code.
const { MONGO_URI } = process.env;

if (!MONGO_URI) {
	// Stop here: on Render a failed start keeps the previous version running
	console.error("MONGO_URI is not set");
	process.exit(1);
}

mongoose
	.connect(MONGO_URI)
	.then(() => console.log("Connected to mongo DB"))
	.catch((e) => console.log(e));
