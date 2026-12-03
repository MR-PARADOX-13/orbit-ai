import { NextResponse } from "next/server";
import { validateImage, describeImage } from "@/lib/image/vision";

export async function POST(req: Request) {
  let file: unknown;
  try {
    file = (await req.formData()).get("image");
  } catch {
    return NextResponse.json({ error: "Expected a multipart form with an 'image' field." }, { status: 400 });
  }
  if (!file || typeof file !== "object" || !("size" in file)) {
    return NextResponse.json({ error: "No image uploaded." }, { status: 400 });
  }
  const f = file as { type: string; size: number; arrayBuffer: () => Promise<ArrayBuffer> };
  const check = validateImage({ type: f.type, size: f.size });
  if (!check.ok) return NextResponse.json({ error: check.reason }, { status: 415 });

  // Not persisted, not later re-read: buffer is dropped after this request.
  const result = await describeImage(Buffer.from(await f.arrayBuffer()), f.type);
  if (!result.ok) {
    return NextResponse.json({ configured: false, message: result.label, attributes: [] }, { status: 501 });
  }
  return NextResponse.json({ configured: true, label: result.label, attributes: result.attributes });
}
