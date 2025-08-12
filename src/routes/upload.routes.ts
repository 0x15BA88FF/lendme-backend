import { Router, Request, Response } from "express";
import express from "express";
import crypto from "crypto";
import { supabase, supabaseAdmin } from "../config/superbase";
import { supabaseVerifiedOnly } from "../middleware/auth.middleware";

const router = Router();

const BUCKET = process.env.SUPABASE_AVATARS_BUCKET || "avatars";
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 2 * 1024 * 1024;

const IDCARD_BUCKET = process.env.SUPABASE_IDCARDS_BUCKET || "id-cards";
const ALLOWED_ID = new Set(["image/jpeg", "image/png"]);
const MAX_ID_BYTES = 10 * 1024 * 1024;

function extFromContentType(ct: string): string {
    if (ct === "image/jpeg") return "jpg";
    if (ct === "image/png") return "png";
    if (ct === "image/webp") return "webp";
    return "bin";
}

router.post(
    "/avatar",
    supabaseVerifiedOnly,
    express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: MAX_BYTES }),
    async (req: Request, res: Response) => {
        const contentType = (req.headers["content-type"] || "").toString();
        if (!ALLOWED.has(contentType)) return res.status(415).json({ error: "Unsupported media type" });

        const body = req.body as Buffer;
        if (!Buffer.isBuffer(body) || body.length === 0) return res.status(400).json({ error: "Empty body" });
        if (body.length > MAX_BYTES) return res.status(413).json({ error: "File too large" });

        const userId = req.user?.id;
        console.log(req.user);
        if (!userId) return res.status(401).json({ error: "Unauthorized" });

        const ext = extFromContentType(contentType);
        const slug = crypto.randomBytes(8).toString("hex");
        const objectPath = `${userId}/avatar-${Date.now()}-${slug}.${ext}`;

        const { data, error } = await supabase.storage
            .from(BUCKET)
            .upload(objectPath, body, { contentType, upsert: true });
        if (error) return res.status(400).json({ error: error.message });

        const { data: pub } = supabase.storage.from(BUCKET).getPublicUrl(objectPath);
        if (pub?.publicUrl) return res.status(201).json({ path: data?.path, publicUrl: pub.publicUrl });

        const { data: signed, error: sErr } = await supabase.storage
            .from(BUCKET)
            .createSignedUrl(objectPath, 60 * 5);
        if (sErr) return res.status(201).json({ path: data?.path });
        return res.status(201).json({ path: data?.path, signedUrl: signed?.signedUrl });
    }
);

export default router;

router.post(
    "/id/front",
    supabaseVerifiedOnly,
    express.raw({ type: ["image/jpeg", "image/png"], limit: MAX_ID_BYTES }),
    async (req: Request, res: Response) => {
        const contentType = (req.headers["content-type"] || "").toString();
        if (!ALLOWED_ID.has(contentType)) return res.status(415).json({ error: "Unsupported media type" });
        const body = req.body as Buffer;
        if (!Buffer.isBuffer(body) || body.length === 0) return res.status(400).json({ error: "Empty body" });
        if (body.length > MAX_ID_BYTES) return res.status(413).json({ error: "File too large" });

        const userId = req.user?.id;
        if (!userId) return res.status(401).json({ error: "Unauthorized" });

        const ext = contentType === "image/jpeg" ? "jpg" : "png";
        const slug = crypto.randomBytes(8).toString("hex");
        const objectPath = `${userId}/id-front-${Date.now()}-${slug}.${ext}`;

        const client = supabaseAdmin ?? supabase;
        const { data, error } = await client.storage
            .from(IDCARD_BUCKET)
            .upload(objectPath, body, { contentType, upsert: true });
        if (error) return res.status(400).json({ error: error.message });
        
        return res.status(201).json({ path: data?.path });
    }
);

router.post(
    "/id/back",
    supabaseVerifiedOnly,
    express.raw({ type: ["image/jpeg", "image/png"], limit: MAX_ID_BYTES }),
    async (req: Request, res: Response) => {
        const contentType = (req.headers["content-type"] || "").toString();
        if (!ALLOWED_ID.has(contentType)) return res.status(415).json({ error: "Unsupported media type" });
        const body = req.body as Buffer;
        if (!Buffer.isBuffer(body) || body.length === 0) return res.status(400).json({ error: "Empty body" });
        if (body.length > MAX_ID_BYTES) return res.status(413).json({ error: "File too large" });

        const userId = req.user?.id;
        if (!userId) return res.status(401).json({ error: "Unauthorized" });

        const ext = contentType === "image/jpeg" ? "jpg" : "png";
        const slug = crypto.randomBytes(8).toString("hex");
        const objectPath = `${userId}/id-back-${Date.now()}-${slug}.${ext}`;

        const client = supabaseAdmin ?? supabase;
        const { data, error } = await client.storage
            .from(IDCARD_BUCKET)
            .upload(objectPath, body, { contentType, upsert: true });
        if (error) return res.status(400).json({ error: error.message });
        return res.status(201).json({ path: data?.path });
    }
);