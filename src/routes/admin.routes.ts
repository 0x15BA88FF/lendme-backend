import { Router, Request, Response } from "express";
import Joi from "joi";
import { adminOnly } from "../middleware/auth.middleware";
import { supabaseAdmin } from "../config/superbase";

const router = Router();

const IDCARD_BUCKET = process.env.SUPABASE_IDCARDS_BUCKET || "id-cards";
if (!supabaseAdmin) {}

router.get("/id-cards/:userId/list", adminOnly, async (req: Request, res: Response) => {
    if (!supabaseAdmin) return res.status(500).json({ error: "Service role client not configured" });
    const userId = req.params.userId;
    const { data, error } = await supabaseAdmin.storage.from(IDCARD_BUCKET).list(userId, {
        limit: 100,
        sortBy: { column: "name", order: "asc" },
    });
    if (error) return res.status(400).json({ error: error.message });
    const objects = (data || []).map((o) => ({ name: o.name, id: o.id, updatedAt: o.updated_at, size: o.metadata?.size }));
    return res.status(200).json({ objects });
});

const signSchema = Joi.object({ path: Joi.string().min(1).required(), expiresIn: Joi.number().integer().min(60).max(60 * 60).default(300) });

router.post("/id-cards/sign", adminOnly, async (req: Request, res: Response) => {
    if (!supabaseAdmin) return res.status(500).json({ error: "Service role client not configured" });
    const { value, error } = signSchema.validate(req.body);
    if (error) return res.status(400).json({ error: error.message });
    const { path, expiresIn } = value;
    const { data, error: sErr } = await supabaseAdmin.storage.from(IDCARD_BUCKET).createSignedUrl(path, expiresIn);
    if (sErr) return res.status(400).json({ error: sErr.message });
    return res.status(200).json({ signedUrl: data?.signedUrl });
});

export default router;

const pendingQuerySchema = Joi.object({
    limit: Joi.number().integer().min(1).max(200).default(50),
    offset: Joi.number().integer().min(0).default(0),
});

router.get("/users/pending-kyc", adminOnly, async (req: Request, res: Response) => {
    if (!supabaseAdmin) return res.status(500).json({ error: "Service role client not configured" });
    const { value, error } = pendingQuerySchema.validate(req.query);
    if (error) return res.status(400).json({ error: error.message });
    const { limit, offset } = value as { limit: number; offset: number };

    const rangeStart = offset;
    const rangeEnd = offset + limit - 1;

    const { data, error: dbErr, count } = await supabaseAdmin
        .from("users")
        .select("id, email, phone, full_name, kyc_status, created_at, updated_at", { count: "exact" })
        .eq("kyc_status", "pending")
        .order("created_at", { ascending: false })
        .range(rangeStart, rangeEnd);

    if (dbErr) return res.status(400).json({ error: dbErr.message });
    return res.status(200).json({ items: data ?? [], total: count ?? null, limit, offset });
});

const kycParamSchema = Joi.object({ userId: Joi.string().uuid({ version: "uuidv4" }).required() });
const rejectBodySchema = Joi.object({ reason: Joi.string().max(500).optional() });

router.post("/users/:userId/kyc/approve", adminOnly, async (req: Request, res: Response) => {
    if (!supabaseAdmin) return res.status(500).json({ error: "Service role client not configured" });
    const { error: pErr } = kycParamSchema.validate(req.params);
    if (pErr) return res.status(400).json({ error: pErr.message });
    const userId = req.params.userId;

    const { data, error } = await supabaseAdmin
        .from("users")
        .update({ kyc_status: "verified" })
        .eq("id", userId)
        .select("id, kyc_status")
        .single();
    if (error) return res.status(400).json({ error: error.message });
    return res.status(200).json({ user: data });
});

router.post("/users/:userId/kyc/reject", adminOnly, async (req: Request, res: Response) => {
    if (!supabaseAdmin) return res.status(500).json({ error: "Service role client not configured" });
    const { error: pErr } = kycParamSchema.validate(req.params);
    if (pErr) return res.status(400).json({ error: pErr.message });
    const { value, error: bErr } = rejectBodySchema.validate(req.body);
    if (bErr) return res.status(400).json({ error: bErr.message });
    const userId = req.params.userId;
    const { data, error } = await supabaseAdmin
        .from("users")
        .update({ kyc_status: "rejected" })
        .eq("id", userId)
        .select("id, kyc_status")
        .single();
    if (error) return res.status(400).json({ error: error.message });
    return res.status(200).json({ user: data });
});