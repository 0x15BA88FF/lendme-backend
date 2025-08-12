import { Router, Request, Response } from "express";
import Joi from "joi";
import { supabase } from "../config/superbase";
import { hashPassword } from "../utils/crypto";
import { RegisterRequest, OtpSendRequest, OtpVerifyRequest, LoginRequest } from "../types/auth.types";
import { verifyPassword } from "../utils/crypto";
import { signJwt } from "../utils/jwt";
import { SUPPORTED_CURRENCIES } from "../config/currencies";

const router = Router();

const registerSchema = Joi.object<RegisterRequest>({
    email: Joi.string().email().required(),
    phone: Joi.string().min(8).max(15).required(),
    password: Joi.string().min(8).max(128).required(),
    full_name: Joi.string().min(4).max(120).required(),
    pin: Joi.string().length(4).pattern(/^[0-9]+$/).required(),
});

const otpSendSchema = Joi.object<OtpSendRequest>({
    channel: Joi.string().valid("email").required(),
    destination: Joi.string().required(),
});

const otpVerifySchema = Joi.object<OtpVerifyRequest>({
    channel: Joi.string().valid("email").required(),
    destination: Joi.string().required(),
    code: Joi.string().length(6).required(),
});

router.post("/register", async (req: Request, res: Response) => {
    const { value, error } = registerSchema.validate(req.body);
    if (error) return res.status(400).json({ error: error.message });

    const { email, phone, password, full_name, pin } = value;

    const { data: existingByEmail, error: emailErr } = await supabase
        .from("users")
        .select("id")
        .eq("email", email)
        .maybeSingle();
    if (emailErr) return res.status(500).json({ error: emailErr.message });
    if (existingByEmail) return res.status(409).json({ error: "Email already registered" });

    const { data: existingByPhone, error: phoneErr } = await supabase
        .from("users")
        .select("id")
        .eq("phone", phone)
        .maybeSingle();
    if (phoneErr) return res.status(500).json({ error: phoneErr.message });
    if (existingByPhone) return res.status(409).json({ error: "Phone already registered" });

    const password_hash = hashPassword(password);
    const pin_hash = hashPassword(pin);

    const { data: inserted, error: insertErr } = await supabase
        .from("users")
        .insert({ email, phone, password_hash, full_name: full_name ?? "", pin_hash })
        .select("id, email, phone, full_name")
        .single();

    if (insertErr) return res.status(500).json({ error: insertErr.message });

    return res.status(201).json({ user: inserted });
});

router.post("/otp/email/send", async (req: Request, res: Response) => {
    const schema = Joi.object({ email: Joi.string().email().required(), redirectTo: Joi.string().uri().optional() });
    const { value, error } = schema.validate(req.body);
    if (error) return res.status(400).json({ error: error.message });
    const { email, redirectTo } = value;
    const { error: e } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo } });
    if (e) return res.status(400).json({ error: e.message });
    return res.status(200).json({ message: "Email OTP sent" });
});

router.post("/otp/verify", async (req: Request, res: Response) => {
    const schema = Joi.object({ type: Joi.string().valid("email").required(), email: Joi.string().email().required(), token: Joi.string().required() });
    const { value, error } = schema.validate(req.body);
    if (error) return res.status(400).json({ error: error.message });
    const { type, email, token } = value as any;
    
    if (type === "email" && email) {
        const { data, error: e } = await supabase.auth.verifyOtp({ type: "email", email, token });
        if (e || !data?.session) return res.status(400).json({ error: e?.message || "Verification failed" });
        await supabase
            .from("users")
            .update({ email_verified: true, email_verified_at: new Date().toISOString() } as any)
            .eq("email", email);
        return res.status(200).json({ access_token: data.session.access_token, user: data.user });
    }
    
    return res.status(400).json({ error: "Invalid request" });
});

const loginSchema = Joi.alternatives<LoginRequest>().try(
    Joi.object({ email: Joi.string().email().required(), password: Joi.string().required() }),
    Joi.object({ phone: Joi.string().min(8).max(15).required(), password: Joi.string().required() })
);

router.post("/login", async (req: Request, res: Response) => {
    const { value, error } = loginSchema.validate(req.body);
    if (error) return res.status(400).json({ error: error.message });

    if ((value as any).email) {
        const { data: user, error: err } = await supabase
            .from("users")
            .select("id, email, phone, full_name, password_hash, email_verified, pin_hash")
            .eq("email", (value as any).email)
            .single();
        if (err) return res.status(400).json({ error: "Invalid credentials" });
        if (!verifyPassword((value as any).password, user.password_hash)) {
            return res.status(400).json({ error: "Invalid credentials" });
        }
        const { password_hash, pin_hash, ...publicUser } = user as any;
        const token = signJwt(
            {
                sub: user.id,
                email: user.email,
                phone: user.phone,
                email_verified: Boolean((user as any).email_verified),
            },
            process.env.JWT_SECRET as string,
            process.env.JWT_EXPIRES_IN || "1d"
        );
        return res.status(200).json({ user: publicUser, token });
    } else {
        const { data: user, error: err } = await supabase
            .from("users")
            .select("id, email, phone, full_name, password_hash, email_verified, pin_hash")
            .eq("phone", (value as any).phone)
            .single();
        if (err) return res.status(400).json({ error: "Invalid credentials" });
        if (!verifyPassword((value as any).password, user.password_hash)) {
            return res.status(400).json({ error: "Invalid credentials" });
        }
        const { password_hash, pin_hash, ...publicUser } = user as any;
        const token = signJwt(
            {
                sub: user.id,
                email: user.email,
                phone: user.phone,
                email_verified: Boolean((user as any).email_verified),
            },
            process.env.JWT_SECRET as string,
            process.env.JWT_EXPIRES_IN || "1d"
        );
        return res.status(200).json({ user: publicUser, token });
    }
});

// Get supported currencies (public endpoint)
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