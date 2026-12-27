import { toast as sonner } from "sonner";

type ToastType = "success" | "error" | "warning" | "info";

const show = (type: ToastType) => (message: string, duration?: number) => {
  sonner[type](message, duration ? { duration } : undefined);
};
const api = {
  toast: (message: string, type: ToastType = "info", duration?: number) =>
    show(type)(message, duration),
  success: show("success"),
  error: show("error"),
  warning: show("warning"),
  info: show("info"),
};

export function useToast() {
  return api;
}
