// ลบไฟล์ที่ไม่ถูกใช้ 7 วัน (วันละครั้ง)
import { getStore } from "@netlify/blobs";
import { fileService, blobStore } from "../../lib/files.mjs";

export default async () => {
  await fileService(getStore({ name: "nova", consistency: "strong" }), blobStore(), Error).purge();
};
export const config = { schedule: "0 20 * * *" };
