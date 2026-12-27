import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useNavigate } from "react-router";
import { salesPath } from "./paths";

/** Router used by the sales screens: `refresh` reloads the data on screen. */
export function useRouter() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return useMemo(
    () => ({
      push: (href: string) => void navigate(salesPath(href)),
      replace: (href: string) =>
        void navigate(salesPath(href), { replace: true }),
      refresh: () =>
        void queryClient.invalidateQueries({ queryKey: ["sales"] }),
    }),
    [navigate, queryClient],
  );
}
