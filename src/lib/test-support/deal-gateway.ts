/** Tests only: a Stripe gateway holding every account, set as the default, without touching the database. */
import { setGatewayFactsForTests } from "@/lib/payment-flow-facts";
import { setDefaultGatewayForTests } from "@/lib/payment-gateway-resolver";

export function useReadyStripeDefault() {
  setGatewayFactsForTests([
    {
      code: "stripe",
      name: "Stripe",
      enabled: true,
      hasSecret: true,
      hasWebhook: true,
      accounts: { SUBSCRIPTION: "acct_testSub", OPERATIONS: "acct_testOps", TAX: "acct_testTax" },
      takesSubscriptions: true,
    },
  ]);
  setDefaultGatewayForTests("stripe");
  return () => {
    setGatewayFactsForTests(null);
    setDefaultGatewayForTests(undefined);
  };
}
