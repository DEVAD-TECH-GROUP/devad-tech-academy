import api from "../../api/Api";

// Initialize full or installment payment for a course
export const initializeCoursePayment = (courseId, payload) =>
  api.post(`/student/payments/courses/${courseId}/initialize`, payload);

// Verify Paystack payment after checkout
export const verifyPayment = (reference) =>
  api.post("/student/payments/verify", { reference });

// Get student's course payment history
export const getPaymentHistory = () =>
  api.get("/student/payments/history");

// Get a payment receipt
export const getReceipt = (id) =>
  api.get(`/student/payments/receipts/${id}`);
