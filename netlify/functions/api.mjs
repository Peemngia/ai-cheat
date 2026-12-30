import { getStore } from "@netlify/blobs";
import { createHandler } from "../../lib/handler.mjs";

const handler = createHandler(() => getStore({ name: "nova", consistency: "strong" }));
export default (req, context) => handler(req, context);
export const config = { path: "/api/*" };
