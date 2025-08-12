import { Router, Request, Response } from "express";
import Joi from "joi";
import crypto from "crypto";
import { supabase } from "../config/superbase";
import { Database } from "../types/database.types";
import { requireVerified } from "../middleware/auth.middleware";
import { CURRENCY_CODES, validateCurrencyAmount, getCurrencyConfig } from "../config/currencies";

const router = Router();

type PaystackResponse = {
    status: boolean;
    message: string;
    data: {
        reference: string;
        authorization_url: string;
        status?: string;
    };
};

type Deposit = {
    id: string;
    user_id: string;
    amount: number;
    currency: string;
    paystack_reference: string;
    paystack_authorization_url?: string;
    status: "pending" | "success" | "failed" | "cancelled";
    created_at: string;
    updated_at: string;
};

// Schema for creating a deposit
const createDepositSchema = Joi.object({
    amount: Joi.number().positive().max(10000000).required(), // Max 10M
    currency: Joi.string().valid(...CURRENCY_CODES).default("NGN"),
    email: Joi.string().email().required(),
    callback_url: Joi.string().uri().optional()
});

// Schema for getting deposits with filters
const getDepositsSchema = Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(100).default(20),
    status: Joi.string().valid("pending", "success", "failed", "cancelled").optional(),
    currency: Joi.string().valid(...CURRENCY_CODES).optional()
});

// Schema for getting a single deposit
const getDepositByIdSchema = Joi.object({
    id: Joi.string().uuid().required()
});

// Initialize Paystack transaction
router.post("/initialize", requireVerified, async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { value, error } = createDepositSchema.validate(req.body);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { amount, currency, email, callback_url } = value;

    // Validate transaction minimum
    if (!validateCurrencyAmount(currency, amount)) {
        const config = getCurrencyConfig(currency);
        return res.status(400).json({ 
            error: `Amount must be at least ${config?.symbol}${config?.transactionMinimum} for ${currency}` 
        });
    }

    // Verify the email matches the authenticated user
    if (email !== req.user.email) {
        return res.status(400).json({ error: "Email must match your registered email" });
    }

    try {
        const paystackResponse = await fetch("https://api.paystack.co/transaction/initialize", {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                amount: amount * 100, // Paystack expects amount in kobo (smallest currency unit)
                email: email,
                currency: currency,
                callback_url: callback_url || `${process.env.FRONTEND_URL}/deposits/callback`,
                metadata: {
                    user_id: req.user.id,
                    custom_fields: [
                        {
                            display_name: "User ID",
                            variable_name: "user_id",
                            value: req.user.id
                        }
                    ]
                }
            })
        });

        console.log({
            amount: amount * 100, // Paystack expects amount in kobo (smallest currency unit)
            email: email,
            currency: currency,
            callback_url: callback_url || `${process.env.FRONTEND_URL}/deposits/callback`,
            metadata: {
                user_id: req.user.id,
                custom_fields: [
                    {
                        display_name: "User ID",
                        variable_name: "user_id",
                        value: req.user.id
                    }
                ]
            }
        });

        const paystackData = await paystackResponse.json() as PaystackResponse;

        if (!paystackResponse.ok) {
            return res.status(400).json({ 
                error: "Failed to initialize payment",
                details: paystackData.message 
            });
        }

        // Create deposit record in database
        const { data: deposit, error: createError } = await supabase
            .from("deposits")
            .insert({
                user_id: req.user.id,
                amount: amount,
                currency: currency,
                paystack_reference: paystackData.data.reference,
                status: "pending"
            })
            .select("id, user_id, amount, currency, paystack_reference, status, created_at")
            .single();

        if (createError) {
            return res.status(500).json({ error: createError.message });
        }

        return res.status(201).json({
            message: "Deposit initialized successfully",
            deposit: {
                ...deposit,
                authorization_url: paystackData.data.authorization_url
            }
        });

    } catch (error) {
        console.error("Paystack initialization error:", error);
        return res.status(500).json({ error: "Failed to initialize payment" });
    }
});

// Verify Paystack transaction
router.get("/verify/:reference", requireVerified, async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { reference } = req.params;

    if (!reference) {
        return res.status(400).json({ error: "Reference is required" });
    }

    try {
        // Verify with Paystack
        const paystackResponse = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
            method: "GET",
            headers: {
                "Authorization": `Bearer ${process.env.PAYSTACK_SECRET_KEY}`
            }
        });

        
        const paystackData = await paystackResponse.json() as PaystackResponse;

        if (!paystackResponse.ok) {
            return res.status(400).json({ 
                error: "Failed to verify payment",
                details: paystackData.message 
            });
        }

        // Get deposit from database
        const { data: deposit, error: depositError } = await supabase
            .from("deposits")
            .select("*")
            .eq("paystack_reference", reference)
            .eq("user_id", req.user.id)
            .single();

        if (depositError || !deposit) {
            return res.status(404).json({ error: "Deposit not found" });
        }

        // Update deposit status based on Paystack response
        let status = "pending";
        if (paystackData.data.status === "success") {
            status = "success";
        } else if (paystackData.data.status === "failed") {
            status = "failed";
        } else if (paystackData.data.status === "abandoned") {
            status = "cancelled";
        }

        // Update deposit status
        const { data: updatedDeposit, error: updateError } = await supabase
            .from("deposits")
            .update({ 
                status: status,
                updated_at: new Date().toISOString()
            })
            .eq("id", deposit.id)
            .select("*")
            .single();

        if (updateError) {
            return res.status(500).json({ error: updateError.message });
        }

        return res.status(200).json({
            message: "Payment verification completed",
            deposit: updatedDeposit,
            paystack_data: paystackData.data
        });

    } catch (error) {
        console.error("Paystack verification error:", error);
        return res.status(500).json({ error: "Failed to verify payment" });
    }
});

// Get all deposits for the authenticated user
router.get("/", async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { value, error } = getDepositsSchema.validate(req.query);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { page, limit, status, currency } = value;

    let query = supabase
        .from("deposits")
        .select("*", { count: "exact" })
        .eq("user_id", req.user.id);

    // Apply filters
    if (status) {
        query = query.eq("status", status);
    }

    if (currency) {
        query = query.eq("currency", currency);
    }

    // Apply pagination
    const offset = (page - 1) * limit;
    query = query.range(offset, offset + limit - 1);

    // Order by created_at descending
    query = query.order("created_at", { ascending: false });

    const { data: deposits, error: dbError, count } = await query;

    if (dbError) {
        return res.status(500).json({ error: dbError.message });
    }

    return res.status(200).json({
        deposits: deposits || [],
        pagination: {
            page,
            limit,
            total: count || 0,
            totalPages: Math.ceil((count || 0) / limit)
        }
    });
});

// Get a single deposit by ID (user can only see their own deposits)
router.get("/:id", async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { value, error } = getDepositByIdSchema.validate(req.params);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { id } = value;

    const { data: deposit, error: dbError } = await supabase
        .from("deposits")
        .select("*")
        .eq("id", id)
        .eq("user_id", req.user.id)
        .single();

    if (dbError) {
        return res.status(404).json({ error: "Deposit not found" });
    }

    return res.status(200).json({ deposit });
});

// Paystack webhook handler (no authentication required - Paystack calls this)
router.post("/webhook", async (req: Request, res: Response) => {
    try {
        // Verify webhook signature
        const signature = req.headers["x-paystack-signature"] as string;
        const body = JSON.stringify(req.body);
        const hash = crypto
            .createHmac("sha512", process.env.PAYSTACK_SECRET_KEY!)
            .update(body)
            .digest("hex");

        if (signature !== hash) {
            return res.status(401).json({ error: "Invalid signature" });
        }

        const event = req.body;

        // Handle different webhook events
        switch (event.event) {
            case "charge.success":
                await handleSuccessfulCharge(event.data);
                break;
            case "charge.failed":
                await handleFailedCharge(event.data);
                break;
            case "transfer.success":
                await handleSuccessfulTransfer(event.data);
                break;
            case "transfer.failed":
                await handleFailedTransfer(event.data);
                break;
            default:
                console.log(`Unhandled webhook event: ${event.event}`);
        }

        return res.status(200).json({ status: "success" });

    } catch (error) {
        console.error("Webhook processing error:", error);
        return res.status(500).json({ error: "Webhook processing failed" });
    }
});

// Handle successful charge
async function handleSuccessfulCharge(data: any) {
    const { reference, amount, currency, customer } = data;
    
    try {
        // Update deposit status
        const { data: deposit, error: updateError } = await supabase
            .from("deposits")
            .update({ 
                status: "success",
                updated_at: new Date().toISOString()
            })
            .eq("paystack_reference", reference)
            .select("*")
            .single();

        if (updateError) {
            console.error("Failed to update deposit:", updateError);
            return;
        }

        // Update user's Paystack customer reference if not set
        if (deposit && customer && customer.customer_code) {
            await supabase
                .from("users")
                .update({ 
                    paystack_customer_code: customer.customer_code,
                    updated_at: new Date().toISOString()
                })
                .eq("id", deposit.user_id)
                .is("paystack_customer_code", null);
        }

        console.log(`Deposit ${reference} marked as successful`);
    } catch (error) {
        console.error("Error handling successful charge:", error);
    }
}

// Handle failed charge
async function handleFailedCharge(data: any) {
    const { reference } = data;
    
    try {
        await supabase
            .from("deposits")
            .update({ 
                status: "failed",
                updated_at: new Date().toISOString()
            })
            .eq("paystack_reference", reference);

        console.log(`Deposit ${reference} marked as failed`);
    } catch (error) {
        console.error("Error handling failed charge:", error);
    }
}

// Handle successful transfer
async function handleSuccessfulTransfer(data: any) {
    const { reference } = data;
    console.log(`Transfer ${reference} was successful`);
}

// Handle failed transfer
async function handleFailedTransfer(data: any) {
    const { reference } = data;
    console.log(`Transfer ${reference} failed`);
}

// Get deposit statistics for the authenticated user
router.get("/stats/summary", async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    try {
        // Get total deposits count
        const { count: totalCount } = await supabase
            .from("deposits")
            .select("*", { count: "exact", head: true })
            .eq("user_id", req.user.id);

        // Get successful deposits count
        const { count: successCount } = await supabase
            .from("deposits")
            .select("*", { count: "exact", head: true })
            .eq("user_id", req.user.id)
            .eq("status", "success");

        // Get total amount of successful deposits
        const { data: successfulDeposits } = await supabase
            .from("deposits")
            .select("amount, currency")
            .eq("user_id", req.user.id)
            .eq("status", "success");

        // Calculate total amounts by currency
        const totalsByCurrency = successfulDeposits?.reduce((acc, deposit) => {
            const currency = deposit.currency || "NGN";
            acc[currency] = (acc[currency] || 0) + deposit.amount;
            return acc;
        }, {} as Record<string, number>) || {};

        return res.status(200).json({
            stats: {
                total_deposits: totalCount || 0,
                successful_deposits: successCount || 0,
                total_amounts: totalsByCurrency
            }
        });

    } catch (error) {
        console.error("Error getting deposit stats:", error);
        return res.status(500).json({ error: "Failed to get deposit statistics" });
    }
});

export default router;