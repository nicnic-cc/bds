"use client";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";

export const homeKey = ["home"] as const;

/**
 * Home dashboard snapshot. The server caches the build for 30 seconds, so this
 * poll revalidates that cache rather than rebuilding on every tick.
 */
export function useHome() {
  return useQuery({
    queryKey: homeKey,
    queryFn: api.home,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });
}
