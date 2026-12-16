export type BookingInput = {
  fullName: string;
  email: string;
  phone: string;
  dob: string;
  insurance: string;
  reason: string;
  preferredSpecialty: string;
  visitPreference: string;
  doctorSlug: string;
  startsAt?: string;
};

/**
 * Anonymous email booking is closed. It used to overwrite an existing patient's
 * phone and date of birth. Patients pay for a visit ticket instead.
 */
export async function submitBooking(_input: BookingInput): Promise<string> {
  throw new Error(
    "Public booking by email is closed. Sign in, or use a one-time code, and pay for a visit ticket.",
  );
}
