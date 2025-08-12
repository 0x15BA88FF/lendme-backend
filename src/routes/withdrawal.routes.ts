import { Router, Request, Response } from "express";
import Joi from "joi";
import crypto from "crypto";
import { supabase } from "../config/superbase";
import { Database } from "../types/database.types";
import { requireVerified } from "../middleware/auth.middleware";
import { CURRENCY_CODES, validateCurrencyAmount, getCurrencyConfig } from "../config/currencies";

const router = Router();

// Types
type WithdrawalRow = {
  id: string;
  user_id: string;
  amount: number;
  currency: string;
  recipient_code: string | null;
  paystack_reference: string | null;
  status: string;
  created_at: string | null;
  updated_at: string | null;
};

// Schema for withdrawal request
const withdrawalRequestSchema = Joi.object({
    amount: Joi.number().positive().max(1000000).required(), // Max 1M
    currency: Joi.string().valid(...CURRENCY_CODES).default("NGN"),
    bank_code: Joi.string().required(),
    account_number: Joi.string().required(),
    recipient_code: Joi.string().optional()
});

const listSchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
  status: Joi.string().valid("pending","processing","success","failed","cancelled").optional()
});

// Helpers
async function getAvailableBalance(userId: string, currency: string): Promise<number> {
  const { data: deposits } = await supabase
    .from("deposits")
    .select("amount")
    .eq("user_id", userId)
    .eq("status", "success")
    .eq("currency", currency);

  const { data: withdrawals } = await supabase
    .from("withdrawals")
    .select("amount")
    .eq("user_id", userId)
    .eq("status", "success")
    .eq("currency", currency);

  const totalDeposits = deposits?.reduce((s, d) => s + Number(d.amount), 0) ?? 0;
  const totalWithdrawals = withdrawals?.reduce((s, w) => s + Number(w.amount), 0) ?? 0;
  return totalDeposits - totalWithdrawals;
}

// Request a withdrawal
router.post("/request", requireVerified, async (req: Request, res: Response) => {
    if (!req.user?.id) return res.status(401).json({ error: "Unauthorized" });
    
    const { value, error } = withdrawalRequestSchema.validate(req.body);
    if (error) return res.status(400).json({ error: error.message });
    
    const { amount, currency, bank_code, account_number, recipient_code } = value;

    // Validate transaction minimum
    if (!validateCurrencyAmount(currency, amount)) {
        const config = getCurrencyConfig(currency);
        return res.status(400).json({ 
            error: `Amount must be at least ${config?.symbol}${config?.transactionMinimum} for ${currency}` 
        });
    }

    const available = await getAvailableBalance(req.user.id, currency);
    if (available < amount) {
        return res.status(400).json({ error: "Insufficient balance" });
    }

    try {
        const { data: withdrawal, error: createError } = await supabase
            .from("withdrawals")
            .insert({
                user_id: req.user.id,
                amount,
                currency,
                bank_code,
                account_number,
                recipient_code,
                status: "pending"
            })
            .select("id, user_id, amount, currency, bank_code, account_number, recipient_code, status, created_at")
            .single();

        if (createError) {
            return res.status(500).json({ error: createError.message });
        }

        return res.status(201).json({
            message: "Withdrawal request created successfully",
            withdrawal
        });

    } catch (error) {
        console.error("Withdrawal creation error:", error);
        return res.status(500).json({ error: "Failed to create withdrawal request" });
    }
});

// List withdrawals (own)
router.get("/", async (req: Request, res: Response) => {
  if (!req.user?.id) return res.status(401).json({ error: "Unauthorized" });
  const { value, error } = listSchema.validate(req.query);
  if (error) return res.status(400).json({ error: error.message });
  const { page, limit, status } = value;

  let q = supabase.from("withdrawals").select("*", { count: "exact" }).eq("user_id", req.user.id);
  if (status) q = q.eq("status", status);
  const offset = (page - 1) * limit;
  q = q.range(offset, offset + limit - 1).order("created_at", { ascending: false });
  const { data, error: dbErr, count } = await q;
  if (dbErr) return res.status(500).json({ error: dbErr.message });
  return res.status(200).json({ withdrawals: data ?? [], pagination: { page, limit, total: count ?? 0, totalPages: Math.ceil((count ?? 0) / limit) } });
});

// Get single withdrawal
router.get("/:id", async (req: Request, res: Response) => {
  if (!req.user?.id) return res.status(401).json({ error: "Unauthorized" });
  const id = req.params.id;
  const { data, error } = await supabase.from("withdrawals").select("*").eq("id", id).eq("user_id", req.user.id).maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: "Not found" });
  return res.status(200).json({ withdrawal: data });
});

// Webhook (Paystack)
router.post("/webhook", async (req: Request, res: Response) => {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  const signature = req.headers["x-paystack-signature"] as string | undefined;
  if (!secret || !signature) return res.status(401).json({ error: "Unauthorized" });

  const computed = crypto.createHmac("sha512", secret).update(JSON.stringify(req.body)).digest("hex");
  if (computed !== signature) return res.status(401).json({ error: "Invalid signature" });

  const event = req.body?.event as string | undefined;
  const ref = req.body?.data?.reference as string | undefined;
  if (!event || !ref) return res.status(400).json({ error: "Invalid payload" });

  if (event === "transfer.success") {
    await supabase.from("withdrawals").update({ status: "success" }).eq("paystack_reference", ref);
  } else if (event === "transfer.failed") {
    await supabase.from("withdrawals").update({ status: "failed" }).eq("paystack_reference", ref);
  }

  return res.status(200).json({ received: true });
});

export default router;