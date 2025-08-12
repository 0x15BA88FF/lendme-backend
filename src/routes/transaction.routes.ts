import { Router, Request, Response } from "express";
import Joi from "joi";
import { supabase } from "../config/superbase";
import { Database } from "../types/database.types";
import { requireVerified } from "../middleware/auth.middleware";

const router = Router();

type Transaction = Database["public"]["Tables"]["transactions"]["Row"];

// Schema for creating a transaction
const createTransactionSchema = Joi.object({
    loan_id: Joi.string().uuid().required(),
    type: Joi.string().valid("borrow", "repay", "lend").required(),
    paystack_reference: Joi.string().required(),
    status: Joi.string().valid("pending", "success", "failed", "cancelled").default("pending")
});

// Schema for updating a transaction
const updateTransactionSchema = Joi.object({
    status: Joi.string().valid("pending", "success", "failed", "cancelled").required()
});

// Transfer flows removed

// Schema for getting transactions with filters
const getTransactionsSchema = Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(100).default(20),
    type: Joi.string().valid("borrow", "repay", "lend").optional(),
    status: Joi.string().valid("pending", "success", "failed", "cancelled").optional(),
    loan_id: Joi.string().uuid().optional(),
    borrower_id: Joi.string().uuid().optional(),
    loaner_id: Joi.string().uuid().optional()
});

// Schema for getting a single transaction
const getTransactionByIdSchema = Joi.object({
    id: Joi.string().uuid().required()
});

// Create a new transaction (requires authentication and verification)
router.post("/", requireVerified, async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { value, error } = createTransactionSchema.validate(req.body);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { loan_id, type, paystack_reference, status } = value;

    // First, verify the loan exists
    const { data: loan, error: loanError } = await supabase
        .from("loans")
        .select("id, lender_id, borrower_id, loan_type, status, amount")
        .eq("id", loan_id)
        .single();

    if (loanError || !loan) {
        return res.status(404).json({ error: "Loan not found" });
    }

    // Determine borrower_id and loaner_id based on transaction type and new loan_type rules
    let borrower_id: string | null = null;
    let loaner_id: string | null = null;

    if (type === "borrow") {
        if (loan.loan_type === "proposal") {
            // Any user can borrow from a proposal (lender is loan creator)
            borrower_id = req.user.id;
            loaner_id = loan.lender_id;
        } else {
            // Request: borrower is fixed (loan creator); current user becomes lender in a later 'lend' txn
            if (req.user.id === loan.borrower_id) {
                return res.status(400).json({ error: "Borrower has already created this request. Lender should create a lend transaction." });
            }
            borrower_id = loan.borrower_id;
            loaner_id = req.user.id;
            // Normalize this as a 'lend' action since the user is funding a request
            // but to avoid changing API, we allow 'borrow' to set roles accordingly.
        }
    } else if (type === "repay") {
        if (loan.loan_type === "proposal") {
            borrower_id = req.user.id;
            loaner_id = loan.lender_id;
        } else {
            // Request: borrower must be the creator and there must be a lender assigned
            if (req.user.id !== loan.borrower_id) {
                return res.status(403).json({ error: "Only the original borrower can repay this request loan" });
            }
            if (!loan.lender_id) {
                return res.status(400).json({ error: "Loan has not been funded yet" });
            }
            borrower_id = loan.borrower_id;
            loaner_id = loan.lender_id;
        }
    } else if (type === "lend") {
        if (loan.loan_type === "proposal") {
            // Only the lender (creator) should log lend transactions
            if (req.user.id !== loan.lender_id) {
                return res.status(403).json({ error: "Only the loan creator can create lend transactions for proposals" });
            }
            loaner_id = req.user.id;
        } else {
            // Request: another user can fund (not the borrower)
            if (req.user.id === loan.borrower_id) {
                return res.status(403).json({ error: "Borrower cannot lend to their own request" });
            }
            loaner_id = req.user.id;
            borrower_id = loan.borrower_id;
        }
    }

    // Create the transaction
    const { data: transaction, error: createError } = await supabase
        .from("transactions")
        .insert({
            loan_id,
            type,
            paystack_reference,
            status,
            borrower_id,
            loaner_id
        })
        .select("id, loan_id, type, paystack_reference, status, borrower_id, loaner_id, created_at")
        .single();

    if (createError) {
        return res.status(500).json({ error: createError.message });
    }

    return res.status(201).json({ 
        message: "Transaction created successfully",
        transaction 
    });
});

// Get all transactions (admin only or filtered by user)
router.get("/", async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { value, error } = getTransactionsSchema.validate(req.query);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { 
        page, 
        limit, 
        type, 
        status, 
        loan_id, 
        borrower_id, 
        loaner_id 
    } = value;

    let query = supabase
        .from("transactions")
        .select(`
            id, 
            loan_id, 
            type, 
            paystack_reference, 
            status, 
            borrower_id, 
            loaner_id, 
            created_at,
            loan:loans!transactions_loan_id_fkey(id, amount, currency, interest_rate, terms),
            borrower:users!transactions_borrower_id_fkey(id, full_name, email, avatar_url),
            loaner:users!transactions_loaner_id_fkey(id, full_name, email, avatar_url)
        `, { count: "exact" });

    // Apply filters
    if (type) {
        query = query.eq("type", type);
    }

    if (status) {
        query = query.eq("status", status);
    }

    if (loan_id) {
        query = query.eq("loan_id", loan_id);
    }

    if (borrower_id) {
        query = query.eq("borrower_id", borrower_id);
    }

    if (loaner_id) {
        query = query.eq("loaner_id", loaner_id);
    }

    // If user is not admin, only show their transactions
    if (!req.user.is_admin) {
        query = query.or(`borrower_id.eq.${req.user.id},loaner_id.eq.${req.user.id}`);
    }

    // Apply pagination
    const offset = (page - 1) * limit;
    query = query.range(offset, offset + limit - 1);

    // Order by created_at descending
    query = query.order("created_at", { ascending: false });

    const { data: transactions, error: dbError, count } = await query;

    if (dbError) {
        return res.status(500).json({ error: dbError.message });
    }

    return res.status(200).json({
        transactions: transactions || [],
        pagination: {
            page,
            limit,
            total: count || 0,
            totalPages: Math.ceil((count || 0) / limit)
        }
    });
});

// Get a single transaction by ID (user can only see their own transactions unless admin)
router.get("/:id", async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { value, error } = getTransactionByIdSchema.validate(req.params);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { id } = value;

    const { data: transaction, error: dbError } = await supabase
        .from("transactions")
        .select(`
            id, 
            loan_id, 
            type, 
            paystack_reference, 
            status, 
            borrower_id, 
            loaner_id, 
            created_at,
            loan:loans!transactions_loan_id_fkey(id, amount, currency, interest_rate, terms),
            borrower:users!transactions_borrower_id_fkey(id, full_name, email, avatar_url),
            loaner:users!transactions_loaner_id_fkey(id, full_name, email, avatar_url)
        `)
        .eq("id", id)
        .maybeSingle();

    if (dbError) {
        return res.status(500).json({ error: dbError.message });
    }

    if (!transaction) {
        return res.status(404).json({ error: "Transaction not found" });
    }

    // Check if user has permission to view this transaction
    if (!req.user.is_admin && 
        transaction.borrower_id !== req.user.id && 
        transaction.loaner_id !== req.user.id) {
        return res.status(403).json({ error: "Access denied" });
    }

    return res.status(200).json({ transaction });
});

// Get transactions for the authenticated user
router.get("/my/transactions", async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { value, error } = getTransactionsSchema.validate(req.query);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { page, limit, type, status } = value;

    let query = supabase
        .from("transactions")
        .select(`
            id, 
            loan_id, 
            type, 
            paystack_reference, 
            status, 
            borrower_id, 
            loaner_id, 
            created_at,
            loan:loans!transactions_loan_id_fkey(id, amount, currency, interest_rate, terms),
            borrower:users!transactions_borrower_id_fkey(id, full_name, email, avatar_url),
            loaner:users!transactions_loaner_id_fkey(id, full_name, email, avatar_url)
        `, { count: "exact" })
        .or(`borrower_id.eq.${req.user.id},loaner_id.eq.${req.user.id}`);

    // Apply filters
    if (type) {
        query = query.eq("type", type);
    }

    if (status) {
        query = query.eq("status", status);
    }

    // Apply pagination
    const offset = (page - 1) * limit;
    query = query.range(offset, offset + limit - 1);

    // Order by created_at descending
    query = query.order("created_at", { ascending: false });

    const { data: transactions, error: dbError, count } = await query;

    if (dbError) {
        return res.status(500).json({ error: dbError.message });
    }

    return res.status(200).json({
        transactions: transactions || [],
        pagination: {
            page,
            limit,
            total: count || 0,
            totalPages: Math.ceil((count || 0) / limit)
        }
    });
});

// Update transaction status (admin only or transaction participant)
router.put("/:id/status", requireVerified, async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { value: params, error: paramsError } = getTransactionByIdSchema.validate(req.params);
    if (paramsError) {
        return res.status(400).json({ error: paramsError.message });
    }

    const { value: body, error: bodyError } = updateTransactionSchema.validate(req.body);
    if (bodyError) {
        return res.status(400).json({ error: bodyError.message });
    }

    const { id } = params;
    const { status } = body;

    // First, check if the transaction exists and user has permission
    const { data: existingTransaction, error: checkError } = await supabase
        .from("transactions")
        .select("id, borrower_id, loaner_id, status")
        .eq("id", id)
        .single();

    if (checkError) {
        return res.status(404).json({ error: "Transaction not found" });
    }

    // Check if user has permission to update this transaction
    if (!req.user.is_admin && 
        existingTransaction.borrower_id !== req.user.id && 
        existingTransaction.loaner_id !== req.user.id) {
        return res.status(403).json({ error: "You can only update your own transactions" });
    }

    // Prevent updating completed transactions
    if (existingTransaction.status === "success" || existingTransaction.status === "failed") {
        return res.status(400).json({ error: "Cannot update completed transactions" });
    }

    // Update the transaction status
    const { data: updatedTransaction, error: updateError } = await supabase
        .from("transactions")
        .update({ status })
        .eq("id", id)
        .select("id, loan_id, type, paystack_reference, status, borrower_id, loaner_id, created_at")
        .single();

    if (updateError) {
        return res.status(500).json({ error: updateError.message });
    }

    return res.status(200).json({ 
        message: "Transaction status updated successfully",
        transaction: updatedTransaction 
    });
});

router.get("/my/stats", async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { count: totalCount } = await supabase
        .from("transactions")
        .select("*", { count: "exact", head: true })
        .or(`borrower_id.eq.${req.user.id},loaner_id.eq.${req.user.id}`);

    const { count: borrowCount } = await supabase
        .from("transactions")
        .select("*", { count: "exact", head: true })
        .eq("borrower_id", req.user.id)
        .eq("type", "borrow");

    const { count: repayCount } = await supabase
        .from("transactions")
        .select("*", { count: "exact", head: true })
        .eq("borrower_id", req.user.id)
        .eq("type", "repay");

    const { count: lendCount } = await supabase
        .from("transactions")
        .select("*", { count: "exact", head: true })
        .eq("loaner_id", req.user.id)
        .eq("type", "lend");

    const { count: pendingCount } = await supabase
        .from("transactions")
        .select("*", { count: "exact", head: true })
        .or(`borrower_id.eq.${req.user.id},loaner_id.eq.${req.user.id}`)
        .eq("status", "pending");

    const { count: successCount } = await supabase
        .from("transactions")
        .select("*", { count: "exact", head: true })
        .or(`borrower_id.eq.${req.user.id},loaner_id.eq.${req.user.id}`)
        .eq("status", "success");

    const { count: failedCount } = await supabase
        .from("transactions")
        .select("*", { count: "exact", head: true })
        .or(`borrower_id.eq.${req.user.id},loaner_id.eq.${req.user.id}`)
        .eq("status", "failed");

    return res.status(200).json({
        stats: {
            total: totalCount || 0,
            byType: {
                borrow: borrowCount || 0,
                repay: repayCount || 0,
                lend: lendCount || 0
            },
            byStatus: {
                pending: pendingCount || 0,
                success: successCount || 0,
                failed: failedCount || 0
            }
        }
    });
});

export default router;