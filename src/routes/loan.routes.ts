import { Router, Request, Response } from "express";
import Joi from "joi";
import { supabase } from "../config/superbase";
import { Database } from "../types/database.types";
import { requireVerified } from "../middleware/auth.middleware";
import { CURRENCY_CODES, validateCurrencyAmount, getCurrencyConfig } from "../config/currencies";

const router = Router();

type Loan = Database["public"]["Tables"]["loans"]["Row"];

// Schema for creating a loan
const createLoanSchema = Joi.object({
    amount: Joi.number().positive().max(1000000).required(), // Max 1M
    currency: Joi.string().valid(...CURRENCY_CODES).default("NGN"),
    interest_rate: Joi.number().positive().max(100).required(), // Max 100%
    terms: Joi.string().max(1000).optional(),
    repayment_schedule: Joi.string().max(1000).optional(),
    loan_type: Joi.string().valid("request", "proposal").default("proposal")
});

// Schema for updating a loan
const updateLoanSchema = Joi.object({
    amount: Joi.number().positive().max(1000000).optional(),
    currency: Joi.string().valid(...CURRENCY_CODES).optional(),
    interest_rate: Joi.number().positive().max(100).optional(),
    terms: Joi.string().max(1000).optional(),
    repayment_schedule: Joi.string().max(1000).optional()
});

// Schema for getting loans with filters
const getLoansSchema = Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(100).default(20),
    min_amount: Joi.number().positive().optional(),
    max_amount: Joi.number().positive().optional(),
    currency: Joi.string().valid(...CURRENCY_CODES).optional(),
    min_interest_rate: Joi.number().positive().optional(),
    max_interest_rate: Joi.number().positive().optional(),
    lender_id: Joi.string().uuid().optional(),
    borrower_id: Joi.string().uuid().optional(),
    loan_type: Joi.string().valid("request", "proposal").optional(),
    status: Joi.string().valid("open","accepted","rejected","cancelled","closed").optional()
});

// Schema for getting a single loan
const getLoanByIdSchema = Joi.object({
    id: Joi.string().uuid().required()
});

// Create a new loan (requires authentication and verification)
router.post("/", requireVerified, async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { value, error } = createLoanSchema.validate(req.body);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { amount, currency, interest_rate, terms, repayment_schedule, loan_type } = value;

    // Validate transaction minimum
    if (!validateCurrencyAmount(currency, amount)) {
        const config = getCurrencyConfig(currency);
        return res.status(400).json({ 
            error: `Amount must be at least ${config?.symbol}${config?.transactionMinimum} for ${currency}` 
        });
    }

    // Create the loan. If proposal: creator is lender. If request: creator is borrower.
    const insertData: any = {
        amount,
        currency,
        interest_rate,
        terms,
        repayment_schedule,
        loan_type,
        status: 'open',
    };

    if (loan_type === 'proposal') {
        insertData.lender_id = req.user.id;
    } else {
        insertData.borrower_id = req.user.id;
    }

    const { data: loan, error: createError } = await supabase
        .from("loans")
        .insert(insertData)
        .select("id, amount, currency, interest_rate, terms, repayment_schedule, lender_id, borrower_id, loan_type, status, created_at, updated_at")
        .single();

    if (createError) {
        return res.status(500).json({ error: createError.message });
    }

    return res.status(201).json({ 
        message: "Loan created successfully",
        loan 
    });
});

// Get all loans (public endpoint with optional filters)
router.get("/", async (req: Request, res: Response) => {
    const { value, error } = getLoansSchema.validate(req.query);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { 
        page, 
        limit, 
        min_amount, 
        max_amount, 
        currency, 
        min_interest_rate, 
        max_interest_rate, 
        lender_id,
        borrower_id,
        loan_type,
        status
    } = value;

    let query = supabase
        .from("loans")
        .select(`
            id, 
            amount, 
            currency, 
            interest_rate, 
            terms, 
            repayment_schedule, 
            lender_id,
            borrower_id,
            loan_type,
            status,
            created_at, 
            updated_at,
            lender:users!loans_lender_id_fkey(id, full_name, email, avatar_url),
            borrower:users!loans_borrower_id_fkey(id, full_name, email, avatar_url)
        `, { count: "exact" });

    // Apply filters
    if (min_amount !== undefined) {
        query = query.gte("amount", min_amount);
    }

    if (max_amount !== undefined) {
        query = query.lte("amount", max_amount);
    }

    if (currency) {
        query = query.eq("currency", currency);
    }

    if (min_interest_rate !== undefined) {
        query = query.gte("interest_rate", min_interest_rate);
    }

    if (max_interest_rate !== undefined) {
        query = query.lte("interest_rate", max_interest_rate);
    }

    if (lender_id) {
        query = query.eq("lender_id", lender_id);
    }

    if (borrower_id) {
        query = query.eq("borrower_id", borrower_id);
    }

    if (loan_type) {
        query = query.eq("loan_type", loan_type);
    }

    if (status) {
        query = query.eq("status", status);
    }

    // Apply pagination
    const offset = (page - 1) * limit;
    query = query.range(offset, offset + limit - 1);

    // Order by created_at descending
    query = query.order("created_at", { ascending: false });

    const { data: loans, error: dbError, count } = await query;

    if (dbError) {
        return res.status(500).json({ error: dbError.message });
    }

    return res.status(200).json({
        loans: loans || [],
        pagination: {
            page,
            limit,
            total: count || 0,
            totalPages: Math.ceil((count || 0) / limit)
        }
    });
});

// Get a single loan by ID (public endpoint)
router.get("/:id", async (req: Request, res: Response) => {
    const { value, error } = getLoanByIdSchema.validate(req.params);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { id } = value;

    const { data: loan, error: dbError } = await supabase
        .from("loans")
        .select(`
            id, 
            amount, 
            currency, 
            interest_rate, 
            terms, 
            repayment_schedule, 
            lender_id,
            borrower_id,
            loan_type,
            status,
            created_at, 
            updated_at,
            lender:users!loans_lender_id_fkey(id, full_name, email, avatar_url),
            borrower:users!loans_borrower_id_fkey(id, full_name, email, avatar_url)
        `)
        .eq("id", id)
        .maybeSingle();

    if (dbError) {
        return res.status(500).json({ error: dbError.message });
    }

    if (!loan) {
        return res.status(404).json({ error: "Loan not found" });
    }

    return res.status(200).json({ loan });
});

// Get loans created by the authenticated user
router.get("/my/created", async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { value, error } = getLoansSchema.validate(req.query);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { page, limit } = value;

    let query = supabase
        .from("loans")
        .select(`
            id, 
            amount, 
            currency, 
            interest_rate, 
            terms, 
            repayment_schedule, 
            lender_id,
            borrower_id,
            loan_type,
            status,
            created_at, 
            updated_at
        `, { count: "exact" })
        .or(`lender_id.eq.${req.user.id},borrower_id.eq.${req.user.id}`);

    // Apply pagination
    const offset = (page - 1) * limit;
    query = query.range(offset, offset + limit - 1);

    // Order by created_at descending
    query = query.order("created_at", { ascending: false });

    const { data: loans, error: dbError, count } = await query;

    if (dbError) {
        return res.status(500).json({ error: dbError.message });
    }

    return res.status(200).json({
        loans: loans || [],
        pagination: {
            page,
            limit,
            total: count || 0,
            totalPages: Math.ceil((count || 0) / limit)
        }
    });
});

// Update a loan (only creator can update)
router.put("/:id", requireVerified, async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { value, error } = updateLoanSchema.validate(req.body);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { id } = req.params;
    const body = value;

    // Get the loan to check ownership
    const { data: existingLoan, error: fetchError } = await supabase
        .from("loans")
        .select("lender_id, borrower_id, loan_type")
        .eq("id", id)
        .single();

    if (fetchError || !existingLoan) {
        return res.status(404).json({ error: "Loan not found" });
    }

    // Check if user is the creator of the loan
    const isCreator = (existingLoan.loan_type === 'proposal' && existingLoan.lender_id === req.user.id) ||
                     (existingLoan.loan_type === 'request' && existingLoan.borrower_id === req.user.id);

    if (!isCreator) {
        return res.status(403).json({ error: "You can only update your own loans" });
    }

    // Validate transaction minimum if amount is being updated
    if (body.amount && body.currency) {
        if (!validateCurrencyAmount(body.currency, body.amount)) {
            const config = getCurrencyConfig(body.currency);
            return res.status(400).json({ 
                error: `Amount must be at least ${config?.symbol}${config?.transactionMinimum} for ${body.currency}` 
            });
        }
    }

    const updateData: any = {};
    if (body.amount !== undefined) updateData.amount = body.amount;
    if (body.currency !== undefined) updateData.currency = body.currency;
    if (body.interest_rate !== undefined) updateData.interest_rate = body.interest_rate;
    if (body.terms !== undefined) updateData.terms = body.terms;
    if (body.repayment_schedule !== undefined) updateData.repayment_schedule = body.repayment_schedule;
    updateData.updated_at = new Date().toISOString();

    const { data: updatedLoan, error: updateError } = await supabase
        .from("loans")
        .update(updateData)
        .eq("id", id)
        .select("id, amount, currency, interest_rate, terms, repayment_schedule, lender_id, created_at, updated_at")
        .single();

    if (updateError) {
        return res.status(500).json({ error: updateError.message });
    }

    return res.status(200).json({ 
        message: "Loan updated successfully",
        loan: updatedLoan 
    });
});

// Delete a loan (only the lender can delete their own loan)
router.delete("/:id", requireVerified, async (req: Request, res: Response) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Unauthorized" });
    }

    const { value, error } = getLoanByIdSchema.validate(req.params);
    if (error) {
        return res.status(400).json({ error: error.message });
    }

    const { id } = value;

    // First, check if the loan exists and belongs to the authenticated user
    const { data: existingLoan, error: checkError } = await supabase
        .from("loans")
        .select("id, lender_id, borrower_id, loan_type")
        .eq("id", id)
        .single();

    if (checkError) {
        return res.status(404).json({ error: "Loan not found" });
    }

    const isOwner = existingLoan.loan_type === 'proposal'
        ? existingLoan.lender_id === req.user.id
        : existingLoan.borrower_id === req.user.id;
    if (!isOwner) {
        return res.status(403).json({ error: "You can only delete your own loans" });
    }

    // Check if there are any transactions associated with this loan
    const { data: transactions, error: transactionCheckError } = await supabase
        .from("transactions")
        .select("id")
        .eq("loan_id", id)
        .limit(1);

    if (transactionCheckError) {
        return res.status(500).json({ error: transactionCheckError.message });
    }

    if (transactions && transactions.length > 0) {
        return res.status(400).json({ 
            error: "Cannot delete loan with associated transactions" 
        });
    }

    // Delete the loan
    const { error: deleteError } = await supabase
        .from("loans")
        .delete()
        .eq("id", id);

    if (deleteError) {
        return res.status(500).json({ error: deleteError.message });
    }

    return res.status(200).json({ 
        message: "Loan deleted successfully" 
    });
});

export default router;