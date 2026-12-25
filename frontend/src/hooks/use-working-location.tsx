import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useWarehouses } from "@/hooks/queries";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useAppMode } from "@/hooks/use-app-mode";
import type { Warehouse } from "@/types";

function readPreference(key: string | null) {
  return key && typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
}

export function useLocationState() {
  const { user } = useCurrentUser();
  const key = user ? `prodwatch:working-location:${user.ecosystemId ?? ""}:${user.id}` : null;
  const { mode } = useAppMode();
  const warehouses = useWarehouses(true);
  const [preference, setPreference] = useState(() => ({ key, id: readPreference(key) }));

  const reconcile = useCallback(
    (available: Warehouse[]) => {
      const saved = readPreference(key);
      const valid = available.some(({ id }) => id === saved) ? saved : null;
      if (key && saved && !valid) window.localStorage.removeItem(key);
      setPreference((previous) =>
        previous.key === key && previous.id === valid ? previous : { key, id: valid },
      );
    },
    [key],
  );

  useEffect(() => {
    if (warehouses.data && warehouses.isFetchedAfterMount) reconcile(warehouses.data);
  }, [reconcile, warehouses.data, warehouses.isFetchedAfterMount]);

  const preferredId = preference.key === key ? preference.id : null;
  const current =
    warehouses.data?.find(({ id }) => id === preferredId) ??
    (warehouses.data?.length === 1 || mode === "selling" ? warehouses.data?.[0] : undefined);

  function remember(id: string) {
    if (!key) return;
    window.localStorage.setItem(key, id);
    setPreference({ key, id });
  }

  async function refresh() {
    const { data } = await warehouses.refetch({ throwOnError: true });
    const available = data ?? [];
    reconcile(available);
    return available;
  }

  return { warehouses, current, remember, refresh };
}

export const WorkingLocationContext = createContext<ReturnType<typeof useLocationState> | null>(
  null,
);

export function useWorkingLocation() {
  const state = useContext(WorkingLocationContext);
  if (!state) throw new Error("WorkingLocationProvider is required");
  return state;
}
