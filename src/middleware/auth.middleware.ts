import { Request, Response, NextFunction } from "express";
import { verifyJwt } from "../utils/jwt";
import { supabase } from "../config/superbase";

declare global {
    namespace Express {
        interface Request {
            user?: { id: string; email?: string | null; phone?: string | null; email_verified?: boolean; is_admin?: boolean };
        }
    }
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : undefined;
    if (!token) return res.status(401).json({ error: "Missing bearer token" });
    try {
        const payload = verifyJwt<any>(token, process.env.JWT_SECRET as string);
        req.user = {
            id: payload.sub as string,
            email: (payload.email as string) ?? null,
            phone: (payload.phone as string) ?? null,
            email_verified: Boolean(payload.email_verified),
            is_admin: Boolean((payload as any).is_admin),
        };
        next();
    } catch (e: any) {
        return res.status(401).json({ error: e.message || "Invalid token" });
    }
}

export function requireVerified(req: Request, res: Response, next: NextFunction) {
    if (!req.user) return res.status(401).json({ error: "Unauthorized" });
    if (!req.user.email_verified) {
        return res.status(403).json({ error: "Email not verified" });
    }
    next();
}

export const verifiedOnly = [requireAuth, requireVerified];

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
    if (!req.user) return res.status(401).json({ error: "Unauthorized" });
    if (!req.user.is_admin) return res.status(403).json({ error: "Admin access required" });
    next();
}

export const adminOnly = [requireAuth, requireAdmin];

export async function requireSupabaseAuth(req: Request, res: Response, next: NextFunction) {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : undefined;
    if (!token) return res.status(401).json({ error: "Missing bearer token" });
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) return res.status(401).json({ error: "Invalid token" });
    req.user = { id: data.user.id, email: data.user.email ?? null, phone: (data.user.phone as any) ?? null };
    return next();
}

export async function requireDbVerified(req: Request, res: Response, next: NextFunction) {
    if (!req.user?.id) return res.status(401).json({ error: "Unauthorized" });
    try {
        const { supabase } = await import("../config/superbase");
        const { data, error } = await supabase
            .from("users")
            .select("email_verified")
            .eq("id", req.user.id)
            .single();
        if (error) return res.status(500).json({ error: error.message });
        if (!data?.email_verified) {
            return res.status(403).json({ error: "Email not verified" });
        }
        return next();
    } catch (e: any) {
        return res.status(500).json({ error: e.message || "Verification check failed" });
    }
}

export const supabaseVerifiedOnly = [requireSupabaseAuth, requireDbVerified];