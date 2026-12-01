// Projects API (Phase 2).
// GET  /api/projects?wallet=g1...   list projects owned by a wallet
// POST /api/projects               create a project profile (idempotent
//                                   by name per owner: re-creating the same
//                                   project name returns the existing row)
// Identity is the connected Adena address; there is no signed auth yet
// (Phase 4/6 adds signature verification). The server only checks that
// the wallet address in the body is a well-formed Gno address.

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isGnoAddress, validateProjectInput } from "@/lib/validation";

function noDb() {
  return NextResponse.json(
    { error: "Not available on this preview." },
    { status: 503 }
  );
}

function badJson(e: unknown) {
  return NextResponse.json(
    { error: "Request body must be valid JSON.", details: [String(e)] },
    { status: 400 }
  );
}

export async function GET(req: Request) {
  const db = getDb();
  if (!db) return noDb();
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  if (!isGnoAddress(wallet)) {
    return NextResponse.json({ error: "wallet must be a valid Gno address (g1...)." }, { status: 400 });
  }
  try {
    const projects = await db.project.findMany({
      where: { walletAddress: wallet },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, description: true, logo: true, walletAddress: true, createdAt: true },
    });
    return NextResponse.json({ projects });
  } catch (e) {
    return NextResponse.json({ error: "Failed to read projects.", details: [String(e)] }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const db = getDb();
  if (!db) return noDb();
  let body: unknown;
  try {
    body = await req.json();
  } catch (e) {
    return badJson(e);
  }
  const parsed = validateProjectInput(body);
  if (!parsed.ok || !parsed.value) {
    return NextResponse.json({ error: "Invalid project.", details: parsed.errors }, { status: 400 });
  }
  const v = parsed.value;
  try {
    // Idempotent by name per owner: the builder's inline "create project"
    // is safe to double-click, and re-selecting the same name reuses it.
    const existing = await db.project.findFirst({
      where: { owner: { walletAddress: v.walletAddress }, name: v.name },
      select: { id: true, name: true, description: true, logo: true, walletAddress: true, createdAt: true },
    });
    if (existing) return NextResponse.json({ project: existing, existing: true }, { status: 200 });

    const user = await db.user.upsert({
      where: { walletAddress: v.walletAddress },
      update: { role: "CREATOR" },
      create: {
        username: `creator-${v.walletAddress.slice(2, 10)}`,
        walletAddress: v.walletAddress,
        role: "CREATOR",
      },
    });

    const project = await db.project.create({
      data: {
        name: v.name,
        description: v.description,
        logo: v.logo ?? null,
        ownerId: user.id,
        walletAddress: v.walletAddress,
      },
      select: { id: true, name: true, description: true, logo: true, walletAddress: true, createdAt: true },
    });
    return NextResponse.json({ project, existing: false }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: "Failed to create project.", details: [String(e)] }, { status: 500 });
  }
}
