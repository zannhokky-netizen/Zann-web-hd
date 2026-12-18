import { NextResponse } from "next/server";

export async function POST(req: Request) {
  try {
    const apiKey = process.env.MAGIC_HOUR_API_KEY;
    const url = process.env.MAGIC_HOUR_UPSCALER_URL;

    if (!apiKey || !url) {
      return NextResponse.json(
        { error: "Environment variable Magic Hour belum lengkap." },
        { status: 503 }
      );
    }

    const body = await req.json();

    const payload = {
      name: body.name || "ZannHD Upscale",
      scale_factor: body.scale_factor ?? 2,
      assets: {
        image_file_path: body.image_file_path ?? body.imageUrl ?? "",
      },
    };

    const upstream = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const data = await upstream.json().catch(() => ({}));

    if (!upstream.ok) {
      return NextResponse.json(
        {
          error:
            data?.message ||
            data?.error ||
            `Magic Hour error (${upstream.status})`,
          detail: data,
        },
        { status: upstream.status }
      );
    }

    return NextResponse.json(data);
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Gagal memproses request ke proxy.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
