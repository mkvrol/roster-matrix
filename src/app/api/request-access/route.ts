import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

const schema = z.object({ email: z.string().trim().toLowerCase().email().max(254) });

/** Public: stores beta access requests, shown on /admin/analytics. */
export async function POST(request: NextRequest) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please enter a valid email address." },
      { status: 400 },
    );
  }

  const { email } = parsed.data;
  try {
    const existing = await prisma.analyticsEvent.findFirst({
      where: {
        eventType: "ACCESS_REQUEST",
        metadata: { path: ["email"], equals: email },
      },
      select: { id: true },
    });
    if (!existing) {
      await prisma.analyticsEvent.create({
        data: { eventType: "ACCESS_REQUEST", metadata: { email } },
      });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[RequestAccess] Failed to save request:", error);
    return NextResponse.json(
      { error: "We couldn't save your request. Please try again." },
      { status: 500 },
    );
  }
}
