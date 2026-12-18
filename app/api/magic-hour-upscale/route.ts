import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const apiKey = process.env.MAGIC_HOUR_API_KEY;
  const endpoint = process.env.MAGIC_HOUR_UPSCALER_URL;

  if (!apiKey || !endpoint) {
    return NextResponse.json(
      {
        status: 'BELUM TERHUBUNG',
        error: 'MAGIC_HOUR_API_KEY atau MAGIC_HOUR_UPSCALER_URL belum diatur di server.',
      },
      { status: 503 }
    );
  }

  try {
    const formData = await req.formData();
    const image = formData.get('image');
    const resolution = String(formData.get('resolution') ?? '2K');
    const hdStrength = Number(formData.get('hdStrength') ?? 50);

    if (!(image instanceof File)) {
      return NextResponse.json(
        { status: 'BELUM TERHUBUNG', error: 'File gambar wajib dikirim.' },
        { status: 400 }
      );
    }

    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(image.type)) {
      return NextResponse.json(
        { status: 'BELUM TERHUBUNG', error: 'Format tidak didukung. Gunakan JPG, PNG, atau WEBP.' },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await image.arrayBuffer());
    const upstreamForm = new FormData();
    upstreamForm.append('image', new Blob([buffer], { type: image.type }), image.name);
    upstreamForm.append('resolution', resolution);
    upstreamForm.append('strength', String(hdStrength / 100));

    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: upstreamForm,
    });

    const data = await upstream.json().catch(() => ({}));

    if (!upstream.ok) {
      return NextResponse.json(
        {
          status: 'BELUM TERHUBUNG',
          error: data?.message || `Magic Hour error (${upstream.status}).`,
        },
        { status: upstream.status }
      );
    }

    const resultUrl =
      data?.output_url ??
      data?.url ??
      data?.result_url ??
      data?.data?.url ??
      data?.data?.output_url ??
      null;

    return NextResponse.json({
      status: resultUrl ? 'TERHUBUNG' : 'MENUNGGU_PROSES',
      resultUrl,
      jobId: data?.id ?? data?.job_id ?? null,
      data,
    });
  } catch (err) {
    return NextResponse.json(
      {
        status: 'BELUM TERHUBUNG',
        error: err instanceof Error ? err.message : 'Gagal menghubungi server Magic Hour.',
      },
      { status: 500 }
    );
  }
}
