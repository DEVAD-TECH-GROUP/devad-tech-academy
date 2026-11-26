
import axios from "axios";
import crypto from "node:crypto";
import env from "../../config/env.js";
import { nairaToKobo } from "../../utils/formatCurrency.js";

const paystackAPI = axios.create({
  baseURL: "https://api.paystack.co",
  timeout: 30000,
  headers: {
    Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
    "Content-Type": "application/json",
  },
});

// ── Shared error handler ──────────────────────────────────
const handlePaystackError = (operation, error) => {
  const message =
    error.response?.data?.message ||
    error.message ||
    "Unknown Paystack error";

  console.error(`Paystack ${operation} error: ${message}`);

  throw new Error(`Paystack ${operation} failed: ${message}`);
};

// ── Initialize payment ────────────────────────────────────
export const initializePayment = async ({
  email,
  amount,
  reference,
  metadata = {},
  callbackUrl = null,
}) => {
  try {
    if (!email || !amount || amount <= 0 || !reference) {
      throw new Error("Valid email, amount and reference are required.");
    }

    const response = await paystackAPI.post(
      "/transaction/initialize",
      {
        email,
        amount: nairaToKobo(amount),
        reference,
        metadata,
        ...(callbackUrl && { callback_url: callbackUrl }),
        currency: "NGN",
      }
    );

    return response.data;
  } catch (error) {
    handlePaystackError("initialize", error);
  }
};

// ── Verify payment ────────────────────────────────────────
export const verifyPayment = async (reference) => {
  try {
    if (!reference) {
      throw new Error("Payment reference is required.");
    }

    const response = await paystackAPI.get(
      `/transaction/verify/${encodeURIComponent(reference)}`
    );

    return response.data;
  } catch (error) {
    handlePaystackError("verification", error);
  }
};

// ── Create subscription plan ──────────────────────────────
export const createPlan = async ({
  name,
  interval,
  amount,
}) => {
  try {
    const response = await paystackAPI.post("/plan", {
      name,
      interval,
      amount: nairaToKobo(amount),
    });

    return response.data;
  } catch (error) {
    handlePaystackError("plan creation", error);
  }
};

// ── Create subscription ───────────────────────────────────
export const createSubscription = async ({
  customer,
  plan,
  authorization,
}) => {
  try {
    const response = await paystackAPI.post("/subscription", {
      customer,
      plan,
      authorization,
    });

    return response.data;
  } catch (error) {
    handlePaystackError("subscription creation", error);
  }
};

// ── Cancel subscription ───────────────────────────────────
export const cancelSubscription = async ({
  code,
  token,
}) => {
  try {
    const response = await paystackAPI.post(
      "/subscription/disable",
      {
        code,
        token,
      }
    );

    return response.data;
  } catch (error) {
    handlePaystackError("subscription cancellation", error);
  }
};

// ── Refund payment ────────────────────────────────────────
export const refundPayment = async ({
  transaction,
  amount = null,
}) => {
  try {
    if (!transaction) {
      throw new Error("Transaction reference is required.");
    }

    const response = await paystackAPI.post("/refund", {
      transaction,
      ...(amount !== null && {
        amount: nairaToKobo(amount),
      }),
    });

    return response.data;
  } catch (error) {
    handlePaystackError("refund", error);
  }
};

// ── Create transfer recipient ─────────────────────────────
export const createTransferRecipient = async ({
  name,
  accountNumber,
  bankCode,
}) => {
  try {
    const response = await paystackAPI.post(
      "/transferrecipient",
      {
        type: "nuban",
        name,
        account_number: accountNumber,
        bank_code: bankCode,
        currency: "NGN",
      }
    );

    return response.data;
  } catch (error) {
    handlePaystackError("recipient creation", error);
  }
};

// ── Initiate transfer ─────────────────────────────────────
export const initiateTransfer = async ({
  amount,
  recipient,
  reason,
  reference,
}) => {
  try {
    const response = await paystackAPI.post("/transfer", {
      source: "balance",
      amount: nairaToKobo(amount),
      recipient,
      reason,
      reference,
    });

    return response.data;
  } catch (error) {
    handlePaystackError("transfer", error);
  }
};

// ── Verify bank account ───────────────────────────────────
export const verifyBankAccount = async ({
  accountNumber,
  bankCode,
}) => {
  try {
    const response = await paystackAPI.get("/bank/resolve", {
      params: {
        account_number: accountNumber,
        bank_code: bankCode,
      },
    });

    return response.data;
  } catch (error) {
    handlePaystackError("bank account verification", error);
  }
};

// ── Get list of banks ─────────────────────────────────────
export const getBanks = async () => {
  try {
    const response = await paystackAPI.get("/bank", {
      params: {
        country: "nigeria",
      },
    });

    return response.data;
  } catch (error) {
    handlePaystackError("bank retrieval", error);
  }
};

// ── Verify Paystack webhook signature ─────────────────────
export const verifyWebhook = (signature, rawBody) => {
  try {
    if (!signature || !rawBody || !env.PAYSTACK_SECRET_KEY) {
      return false;
    }

    const body = Buffer.isBuffer(rawBody)
      ? rawBody
      : Buffer.from(rawBody);

    const expectedSignature = crypto
      .createHmac("sha512", env.PAYSTACK_SECRET_KEY)
      .update(body)
      .digest("hex");

    const received = Buffer.from(signature, "hex");
    const expected = Buffer.from(expectedSignature, "hex");

    if (received.length !== expected.length) {
      return false;
    }

    return crypto.timingSafeEqual(received, expected);
  } catch {
    return false;
  }
};
