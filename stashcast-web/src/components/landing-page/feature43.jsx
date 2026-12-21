import { cn } from "cn";
import { Button } from "@/components/ui/button";

const defaultProps = {
  heading: "Everything your store needs to stay stocked",
  features: [
    {
      title: "Flexible CSV Sales Import",
      description:
        "Upload daily, monthly, or yearly sales records from your POS or spreadsheets with automatic duplicate-date checks.",
    },
    {
      title: "Low-Stock Alerts",
      description:
        "Compare live stock on hand against reorder levels automatically to catch low and out-of-stock items early.",
    },
    {
      title: "Multi-Horizon Demand Forecasts",
      description:
        "Predict 7-day, 28-day, and 12-week product demand with interactive charts and accuracy indicators.",
    },
    {
      title: "Central Product Catalog",
      description:
        "Manage every item's category, cost price, reorder target, and stock status in one searchable table.",
    },
    {
      title: "POS Terminal & Auto-Markup",
      description:
        "Process live counter checkouts with automatic stock deduction and category-based selling price markups.",
    },
    {
      title: "StashCast AI Assistant",
      description:
        "Ask plain-language questions about low stock, 7-day demand forecasts, and estimated restock budgets in RM.",
    },
  ],
};

const MAX_FEATURES = 6;

const Feature43 = (props) => {
  const { heading, buttons, features, className } = {
    ...defaultProps,
    ...props,
  };
  const items = (features ?? []).slice(0, MAX_FEATURES);

  return (
    <section className={cn("py-16 md:py-20", className)}>
      <div className="container mx-auto px-4 md:px-6">
        {heading && (
          <div className="mx-auto mb-16 max-w-3xl text-center">
            <h2 className="text-4xl font-semibold tracking-tight text-pretty lg:text-5xl">
              {heading}
            </h2>
          </div>
        )}
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {items.map((feature, i) => (
            <article
              key={i}
              className="flex flex-col rounded-lg border border-border bg-muted/35 p-6"
            >
              <h3 className="mb-3 text-3xl font-bold tracking-tight text-foreground">
                {feature.title}
              </h3>
              <p className="text-sm leading-relaxed text-foreground/75">
                {feature.description}
              </p>
            </article>
          ))}
        </div>
        {buttons?.primary?.url && (
          <div className="mt-16 flex justify-center">
            <Button size="lg" render={<a href={buttons.primary.url} />} nativeButton={false}>{buttons.primary.text}</Button>
          </div>
        )}
      </div>
    </section>
  );
};

export { Feature43 };