"use client";

import NextLink from "next/link";
import { useParams } from "next/navigation";
import type { ComponentProps } from "react";

/** رابط جوه الشركة المفتوحة: "/contacts" بتبقى "/c/<id>/contacts" */
export function Link({ href, ...props }: Omit<ComponentProps<typeof NextLink>, "href"> & { href: string }) {
  const { company } = useParams<{ company: string }>();
  return <NextLink href={href === "/" ? `/c/${company}` : `/c/${company}${href}`} {...props} />;
}
