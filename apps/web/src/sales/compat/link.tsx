import type { ComponentProps } from "react";
import { Link as RouterLink } from "react-router";
import { salesPath } from "./paths";

type Props = Omit<ComponentProps<typeof RouterLink>, "to"> & { href: string };

export default function Link({ href, ...props }: Props) {
  return <RouterLink to={salesPath(href)} {...props} />;
}
