import dotenv from "dotenv";
import logger from "./utils/logger";
import { envSchema } from "./schemas/env";
import express, { Application, Request, Response, NextFunction } from "express";
import authRouter from "./routes/auth.routes";
import authSecureRouter from "./routes/auth.secure.routes";
import uploadRouter from "./routes/upload.routes";
import adminRouter from "./routes/admin.routes";
import userRouter from "./routes/user.routes";
import loanRouter from "./routes/loan.routes";
import transactionRouter from "./routes/transaction.routes";
import depositRouter from "./routes/deposit.routes";
import withdrawalRouter from "./routes/withdrawal.routes";
import { requireAuth } from "./middleware/auth.middleware";

dotenv.config();

const { error: envError, value: env } = envSchema.validate(process.env);

if (envError) {
    throw new Error(`Environment validation failed: ${envError.message}`);
}

const app: Application = express();
const PORT: number = Number(env.PORT ?? 4000);

app.use(express.json({ 
    limit: '10mb'
}));

app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
        return res.status(400).json({ error: 'Invalid JSON format' });
    }
    next(err);
});

app.use("/api/auth", authRouter);
app.use("/api/auth/secure", requireAuth, authSecureRouter);
app.use("/api/upload", requireAuth, uploadRouter);
app.use("/api/admin", requireAuth, adminRouter);
app.use("/api/users", requireAuth, userRouter);
app.use("/api/loans", requireAuth, loanRouter);
app.use("/api/transactions", requireAuth, transactionRouter);
app.use("/api/deposits", requireAuth, depositRouter);
app.use("/api/withdrawals", requireAuth, withdrawalRouter);

try {
    app.listen(PORT, (): void => {
        logger.info(`Server started on port ${PORT}`);
    });
} catch (error) {
    logger.error(`Failed to start server: ${(error as Error).message}`);
}