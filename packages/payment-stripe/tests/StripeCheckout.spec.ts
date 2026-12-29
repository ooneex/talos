import { beforeEach, describe, expect, mock, test } from "bun:test";

import { StripeCheckoutSession } from "@/StripeCheckout";
import type { StripeClient } from "@/StripeClient";

const mockSessionCreate = mock(() => Promise.resolve(createMockSession()));
const mockSessionRetrieve = mock(() => Promise.resolve(createMockSession()));

function createMockClient() {
  return {
    sdk: {
      checkout: {
        sessions: {
          create: mockSessionCreate,
          retrieve: mockSessionRetrieve,
        },
      },
    },
  } as unknown as StripeClient;
}

function createMockSession(overrides = {}) {
  return {
    id: "cs_test123",
    object: "checkout.session",
    url: "https://checkout.stripe.com/c/pay/cs_test123",
    status: "open",
    payment_status: "unpaid",
    customer: "cus_test123",
    customer_email: "user@example.com",
    amount_total: 1999,
    currency: "eur",
    metadata: { plan: "pro" },
    ...overrides,
  };
}

const getCreateArgs = (): any => {
  const calls = mockSessionCreate.mock.calls as unknown[][];
  if (calls.length === 0) throw new Error("No calls recorded");
  return calls[0]?.[0];
};

describe("StripeCheckoutSession", () => {
  let checkout: StripeCheckoutSession;

  beforeEach(() => {
    checkout = new StripeCheckoutSession(createMockClient());
    mockSessionCreate.mockClear();
    mockSessionRetrieve.mockClear();
    mockSessionCreate.mockImplementation(() => Promise.resolve(createMockSession()));
    mockSessionRetrieve.mockImplementation(() => Promise.resolve(createMockSession()));
  });

  describe("create", () => {
    test("should create a session with the required params only", async () => {
      const result = await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
      });

      expect(mockSessionCreate).toHaveBeenCalledTimes(1);
      expect(result.id).toBe("cs_test123");

      const args = getCreateArgs();
      expect(args.line_items).toEqual([{ price: "price_test123", quantity: 1 }]);
      expect(args.mode).toBe("payment");
      expect(args.success_url).toBe("https://example.com/success");
      expect(args.cancel_url).toBeUndefined();
      expect(args.customer).toBeUndefined();
      expect(args.customer_email).toBeUndefined();
      expect(args.metadata).toBeUndefined();
    });

    test("should keep explicit line item quantities", async () => {
      await checkout.create({
        lineItems: [{ price: "price_a", quantity: 3 }, { price: "price_b" }],
        mode: "subscription",
        successUrl: "https://example.com/success",
      });

      const args = getCreateArgs();
      expect(args.line_items).toEqual([
        { price: "price_a", quantity: 3 },
        { price: "price_b", quantity: 1 },
      ]);
    });

    test("should forward the cancel url when provided", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
        cancelUrl: "https://example.com/cancel",
      });

      expect(getCreateArgs().cancel_url).toBe("https://example.com/cancel");
    });

    test("should prefer the customer id over the customer email", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
        customerId: "cus_test123",
        customerEmail: "user@example.com",
      });

      const args = getCreateArgs();
      expect(args.customer).toBe("cus_test123");
      expect(args.customer_email).toBeUndefined();
    });

    test("should use the customer email when no customer id is given", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
        customerEmail: "user@example.com",
      });

      const args = getCreateArgs();
      expect(args.customer).toBeUndefined();
      expect(args.customer_email).toBe("user@example.com");
    });

    test("should forward metadata when provided", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "setup",
        successUrl: "https://example.com/success",
        metadata: { plan: "pro" },
      });

      expect(getCreateArgs().metadata).toEqual({ plan: "pro" });
    });

    test("should leave promotion codes, invoice, address and tax ID to Stripe defaults", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
        customerId: "cus_test123",
      });

      const args = getCreateArgs();
      expect(args.allow_promotion_codes).toBeUndefined();
      expect(args.discounts).toBeUndefined();
      expect(args.invoice_creation).toBeUndefined();
      expect(args.billing_address_collection).toBeUndefined();
      expect(args.tax_id_collection).toBeUndefined();
      expect(args.customer_update).toBeUndefined();
    });

    test("should forward allowPromotionCodes when provided", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
        allowPromotionCodes: false,
      });

      expect(getCreateArgs().allow_promotion_codes).toBe(false);
    });

    test("should map discounts to Stripe promotion codes and coupons", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
        discounts: [{ promotionCode: "promo_test123" }, { coupon: "coupon_test123" }],
      });

      expect(getCreateArgs().discounts).toEqual([{ promotion_code: "promo_test123" }, { coupon: "coupon_test123" }]);
    });

    test("should drop allowPromotionCodes when discounts are given", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
        allowPromotionCodes: true,
        discounts: [{ promotionCode: "promo_test123" }],
      });

      const args = getCreateArgs();
      expect(args.discounts).toEqual([{ promotion_code: "promo_test123" }]);
      expect(args.allow_promotion_codes).toBeUndefined();
    });

    test("should keep allowPromotionCodes when discounts are empty", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
        allowPromotionCodes: true,
        discounts: [],
      });

      const args = getCreateArgs();
      expect(args.discounts).toBeUndefined();
      expect(args.allow_promotion_codes).toBe(true);
    });

    test("should enable invoice creation for a one-time payment", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
        invoiceCreation: true,
      });

      expect(getCreateArgs().invoice_creation).toEqual({ enabled: true, invoice_data: {} });
    });

    test("should forward invoice data", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
        invoiceCreation: { description: "Pro pack", footer: "Thank you", metadata: { orderId: "ord_1" } },
      });

      expect(getCreateArgs().invoice_creation).toEqual({
        enabled: true,
        invoice_data: { description: "Pro pack", footer: "Thank you", metadata: { orderId: "ord_1" } },
      });
    });

    test("should ignore invoice creation outside payment mode", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "subscription",
        successUrl: "https://example.com/success",
        invoiceCreation: true,
      });

      expect(getCreateArgs().invoice_creation).toBeUndefined();
    });

    test("should collect the billing address and tax ID without updating a guest customer", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
        customerEmail: "user@example.com",
        billingAddressCollection: "required",
        taxIdCollection: true,
      });

      const args = getCreateArgs();
      expect(args.billing_address_collection).toBe("required");
      expect(args.tax_id_collection).toEqual({ enabled: true });
      expect(args.customer_update).toBeUndefined();
    });

    test("should save collected details on an existing customer", async () => {
      await checkout.create({
        lineItems: [{ price: "price_test123" }],
        mode: "payment",
        successUrl: "https://example.com/success",
        customerId: "cus_test123",
        billingAddressCollection: "required",
      });

      expect(getCreateArgs().customer_update).toEqual({ address: "auto", name: "auto" });
    });
  });

  describe("get", () => {
    test("should retrieve a session by id", async () => {
      const result = await checkout.get("cs_test123");

      expect(mockSessionRetrieve).toHaveBeenCalledTimes(1);
      expect(mockSessionRetrieve.mock.calls[0]).toEqual(["cs_test123"] as never);
      expect(result.id).toBe("cs_test123");
    });
  });

  describe("mapping", () => {
    test("should map every session field", async () => {
      const result = await checkout.get("cs_test123");

      expect(result).toEqual({
        id: "cs_test123",
        url: "https://checkout.stripe.com/c/pay/cs_test123",
        status: "open",
        paymentStatus: "unpaid",
        customerId: "cus_test123",
        customerEmail: "user@example.com",
        amountTotal: 1999,
        currency: "eur",
        metadata: { plan: "pro" },
      });
    });

    test("should unwrap an expanded customer and fall back to customer details email", async () => {
      mockSessionRetrieve.mockImplementation(() =>
        Promise.resolve(
          createMockSession({
            customer: { id: "cus_expanded" },
            customer_email: null,
            customer_details: { email: "details@example.com" },
          }),
        ),
      );

      const result = await checkout.get("cs_test123");

      expect(result.customerId).toBe("cus_expanded");
      expect(result.customerEmail).toBe("details@example.com");
    });

    test("should null missing customer, email and status and default metadata", async () => {
      mockSessionRetrieve.mockImplementation(() =>
        Promise.resolve(
          createMockSession({
            status: null,
            customer: null,
            customer_email: null,
            amount_total: null,
            currency: null,
            metadata: null,
          }),
        ),
      );

      const result = await checkout.get("cs_test123");

      expect(result.status).toBeNull();
      expect(result.customerId).toBeNull();
      expect(result.customerEmail).toBeNull();
      expect(result.amountTotal).toBeNull();
      expect(result.currency).toBeNull();
      expect(result.metadata).toEqual({});
    });
  });
});
