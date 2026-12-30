// Only successful accounting/inventory mutations invalidate the dashboard.
export const DASHBOARD_DATA_CHANGED = "onehub:dashboard-data-changed";
export function affectsDashboard(
  method: string | undefined,
  url: string | undefined,
) {
  return (
    /^(post|put|patch|delete)$/i.test(method ?? "") &&
    /^\/(?:sales|purchases|customers|suppliers|customer-payments|supplier-payments|expenses|products|categories|sub-categories|stock|settings|sync|business)(?:\/|\?|$)/.test(
      url ?? "",
    )
  );
}
