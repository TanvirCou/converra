import { type ChatOrderStart, isSoldOut, productText } from "@converra/shared";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useWorkspace } from "@/contexts/workspace-context";
import { pictureToSend } from "@/lib/product-image";
import { salesQuery } from "@/sales/api";
import { ProductThumb } from "@/sales/components/products/ProductThumb";

type Product = ChatOrderStart["products"][number] & { sku: string | null };

const ACTIVE = { isActive: true };
const SHOWN = 50;

interface Props {
  onClose: () => void;
  /** The picture with its text, to look over before it is sent. */
  onPicture: (file: File, caption: string) => void;
  /** A product without a picture goes to the message box as text. */
  onText: (text: string) => void;
}

export default function ProductPickerDialog({
  onClose,
  onPicture,
  onText,
}: Props) {
  const { activeWorkspace } = useWorkspace();
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState<string | null>(null);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const { data, error, refetch } = useQuery({
    queryKey: ["sales", activeWorkspace?.id, "getProducts", ACTIVE],
    queryFn: () => salesQuery<Product[]>("getProducts", ACTIVE),
    staleTime: 0,
  });

  const term = q.trim().toLowerCase();
  const matches = (data ?? []).filter((p) =>
    [p.name, p.sku, p.category].some((v) => v?.toLowerCase().includes(term)),
  );

  const choose = async (product: Product) => {
    if (!product.imageUrl) {
      onText(productText(product));
      onClose();
      return;
    }
    setLoading(product.id);
    try {
      const { dataUrl } = await salesQuery<{ dataUrl: string }>(
        "getProductPicture",
        product.id,
      );
      const file = await pictureToSend(dataUrl, product.name);
      // Closed while it loaded: nothing may pop up in the chat after that.
      if (!open.current) return;
      onPicture(file, productText(product));
      onClose();
    } catch (problem) {
      if (!open.current) return;
      toast.error(
        problem instanceof Error
          ? problem.message
          : "The picture could not be loaded. Try again.",
      );
      setLoading(null);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Send a product</DialogTitle>
          <DialogDescription>
            You can look it over and change the text before it is sent.
          </DialogDescription>
        </DialogHeader>
        <Input
          type="search"
          value={q}
          placeholder="Search products"
          aria-label="Search products"
          onChange={(event) => setQ(event.target.value)}
        />
        {!data && !error && (
          <Loader2
            className="mx-auto my-8 size-6 animate-spin text-brand-600"
            aria-label="Loading products"
          />
        )}
        {error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error.message}
          </p>
        )}
        {data && matches.length === 0 && (
          <p className="py-6 text-center text-sm text-gray-500 dark:text-dark-text-tertiary">
            {data.length === 0
              ? "No products yet. Add them under Sales, Products."
              : "No product matches."}
          </p>
        )}
        <ul className="-mx-2 min-h-0 flex-1 overflow-y-auto">
          {matches.slice(0, SHOWN).map((product) => {
            const [name, price] = productText(product).split("\n");
            return (
              <li key={product.id}>
                <button
                  type="button"
                  disabled={loading !== null}
                  onClick={() => void choose(product)}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-gray-100 disabled:opacity-60 dark:hover:bg-dark-tertiary"
                >
                  <ProductThumb
                    url={product.imageUrl}
                    onExpired={() => void refetch()}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{name}</span>
                    <span className="block text-xs text-gray-500 dark:text-dark-text-tertiary">
                      {[
                        price ?? "No price",
                        isSoldOut(product) && "sold out",
                        !product.imageUrl && "no picture, sends as text",
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                  </span>
                  {loading === product.id && (
                    <Loader2 className="size-4 shrink-0 animate-spin" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        {matches.length > SHOWN && (
          <p className="text-xs text-gray-500 dark:text-dark-text-tertiary">
            {matches.length - SHOWN} more. Search to find them.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
