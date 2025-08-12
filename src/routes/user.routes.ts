import { Router, Request, Response } from "express";
import Joi from "joi";
import { supabase } from "../config/superbase";
import { Database } from "../types/database.types";
import { SUPPORTED_CURRENCIES } from "../config/currencies";

const router = Router();

type User = Database["public"]["Tables"]["users"]["Row"];

const getUserByIdSchema = Joi.object({
    id: Joi.string().uuid().required()
});

const getUsersSchema = Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(100).default(20),
    search: Joi.string().min(1).optional(),
    email_verified: Joi.boolean().optional(),
    kyc_status: Joi.string().optional(),
    is_admin: Joi.boolean().optional()
});

router.get("/:id", async (req: Request, res: Response) => {
    const { value, error } = getUserByIdSchema.validate(req.params);
    if (error) return res.status(400).json({ error: error.message });

    const { id } = value;

    const { data: user, error: dbError } = await supabase
        .from("users")
        .select("id, email, full_name, phone, avatar_url, email_verified, kyc_status, trust_score, created_at, updated_at")
        .eq("id", id)
        .maybeSingle();

    if (dbError) {
        return res.status(500).json({ error: dbError.message });
    }

    if (!user) {
        return res.status(404).json({ error: "User not found" });
    }

    return res.status(200).json({ user });
});

router.get("/", async (req: Request, res: Response) => {
    const { value, error } = getUsersSchema.validate(req.query);
    if (error) return res.status(400).json({ error: error.message });

    const { page, limit, search, email_verified, kyc_status, is_admin } = value;

    let query = supabase
        .from("users")
        .select("id, email, full_name, phone, avatar_url, email_verified, kyc_status, trust_score, created_at, updated_at", { count: "exact" });

    if (search) {
        query = query.or(`full_name.ilike.%${search}%,email.ilike.%${search}%,phone.ilike.%${search}%`);
    }

    if (email_verified !== undefined) {
        query = query.eq("email_verified", email_verified);
    }

    if (kyc_status) {
        query = query.eq("kyc_status", kyc_status);
    }

    if (is_admin !== undefined) {
        query = query.eq("is_admin", is_admin);
    }

    const offset = (page - 1) * limit;
    query = query.range(offset, offset + limit - 1);
    query = query.order("created_at", { ascending: false });

    const { data: users, error: dbError, count } = await query;

    if (dbError) {
        return res.status(500).json({ error: dbError.message });
    }

    return res.status(200).json({
        users: users || [],
        pagination: {
            page,
            limit,
            total: count || 0,
            totalPages: Math.ceil((count || 0) / limit)
        }
    });
});

const updateProfileSchema = Joi.object({
    full_name: Joi.string().min(2).max(120).optional(),
    avatar_url: Joi.string().uri().optional(),
    phone: Joi.string().min(8).max(15).optional()
});

// Get current user's profile
router.get("/profile/me", async (req: Request, res: Response) => {
    if (!req.user?.id) return res.status(401).json({ error: "Unauthorized" });

    const { data: user, error: dbError } = await supabase
        .from("users")
        .select("id, email, full_name, phone, avatar_url, email_verified, kyc_status, trust_score, created_at, updated_at")
        .eq("id", req.user.id)
        .single();

    if (dbError) {
        return res.status(500).json({ error: dbError.message });
    }

    if (!user) {
        return res.status(404).json({ error: "User not found" });
    }

    return res.status(200).json({ user });
});

// Update current user's profile
router.put("/profile/me", async (req: Request, res: Response) => {
    if (!req.user?.id) return res.status(401).json({ error: "Unauthorized" });

    const { value, error } = updateProfileSchema.validate(req.body);
    if (error) return res.status(400).json({ error: error.message });

    const { full_name, avatar_url } = value;

    const { data: updatedUser, error: updateError } = await supabase
        .from("users")
        .update({ full_name, avatar_url, updated_at: new Date().toISOString() })
        .eq("id", req.user.id)
        .select("id, email, full_name, phone, avatar_url, email_verified, kyc_status, trust_score, created_at, updated_at")
        .single();

    if (updateError) {
        return res.status(500).json({ error: updateError.message });
    }

    return res.status(200).json({ user: updatedUser });
});

// Get supported currencies
router.get("/currencies", async (req: Request, res: Response) => {
    return res.status(200).json({
        currencies: SUPPORTED_CURRENCIES.map(currency => ({
            code: currency.code,
            subunit: currency.subunit,
            description: currency.description,
            transactionMinimum: currency.transactionMinimum,
            symbol: currency.symbol
        }))
    });
});

export default router;