import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  fetchDoctors,
  fetchRegisteredPatients,
  removeRegisteredPatient,
  type Doctor,
  type RegisteredPatient,
} from "@/lib/portal/queries";

export const Route = createFileRoute("/admin/patients")({
  component: AdminPatients,
});

function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

function AdminPatients() {
  const [patients, setPatients] = useState<RegisteredPatient[]>([]);
  const [totalPatients, setTotalPatients] = useState(0);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState<RegisteredPatient | null>(null);
  const [removing, setRemoving] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const [result, d] = await Promise.all([
        fetchRegisteredPatients(),
        fetchDoctors(),
      ]);
      setPatients(result.registered);
      setTotalPatients(result.totalPatients);
      setDoctors(d);
      setError(null);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to load registered patients",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const doctorName = useMemo(
    () => new Map(doctors.map((d) => [d.id, d.name])),
    [doctors],
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter((p) =>
      [p.full_name, p.phone, p.account?.email].some((v) =>
        (v ?? "").toLowerCase().includes(q),
      ),
    );
  }, [patients, search]);

  async function confirmRemove() {
    if (!pending) return;
    setRemoving(true);
    setError(null);
    try {
      await removeRegisteredPatient(pending.id);
      setNotice(
        `${pending.full_name}'s profile was removed. Their patient record is kept and they can be re-enrolled.`,
      );
      setPending(null);
      await load();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not remove this patient profile.",
      );
      setPending(null);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl text-primary">
            Registered patients
          </h2>
          <p className="text-sm text-muted-foreground">
            Patients who have activated a sign-in account for the patient
            portal.
          </p>
        </div>
        <Input
          className="w-full max-w-xs"
          placeholder="Search name, phone or email"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {notice ? <p className="text-sm text-emerald-700">{notice}</p> : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <div className="overflow-hidden rounded-lg border border-border bg-card shadow-card">
        <div className="bg-primary px-4 py-2 text-sm text-primary-foreground">
          {loading
            ? "Loading…"
            : `${patients.length} of ${totalPatients} patients registered`}
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Account email</TableHead>
              <TableHead>Date of birth</TableHead>
              <TableHead>Assigned doctor</TableHead>
              <TableHead>Registered on</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((p) => (
              <TableRow key={p.id}>
                <TableCell className="font-medium">{p.full_name}</TableCell>
                <TableCell>{p.phone ?? "—"}</TableCell>
                <TableCell>{p.account?.email || "—"}</TableCell>
                <TableCell>{formatDate(p.dob)}</TableCell>
                <TableCell>
                  {p.assigned_doctor_id
                    ? (doctorName.get(p.assigned_doctor_id) ?? "—")
                    : "—"}
                </TableCell>
                <TableCell>{formatDate(p.account?.registered_at)}</TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="outline"
                    size="pill"
                    className="border-destructive text-destructive hover:bg-destructive hover:text-destructive-foreground"
                    onClick={() => {
                      setNotice(null);
                      setPending(p);
                    }}
                  >
                    Remove profile
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {!loading && visible.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className="py-6 text-center text-sm text-muted-foreground"
                >
                  {patients.length === 0
                    ? "No patients have registered yet."
                    : "No registered patients match your search."}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>

      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => (!open && !removing ? setPending(null) : null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove {pending?.full_name}&apos;s profile?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This deletes their patient portal sign-in account, so they can no
              longer log in. Their patient record, appointments and medical
              history stay in the system, and staff can send a new enrollment
              code later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={removing}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void confirmRemove();
              }}
            >
              {removing ? "Removing…" : "Remove profile"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
