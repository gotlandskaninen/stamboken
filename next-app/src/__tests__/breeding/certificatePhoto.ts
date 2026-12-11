import { screen, fireEvent } from "@testing-library/react";

// What the mocked uploadCertificatePhoto answers: the item the registration then names (#463)
export const PHOTO_ITEM_ID = 7;
export const uploadedPhoto = () =>
  Promise.resolve({
    success: true as const,
    data: { item_id: PHOTO_ITEM_ID, document_id: 8 },
  });

// jsdom has no object URLs; the thumbnail makes one
URL.createObjectURL = () => "blob:photo";
URL.revokeObjectURL = () => undefined;

export const chooseCertificatePhoto = async () => {
  fireEvent.change(screen.getByLabelText("Ta foto av intyget"), {
    target: {
      files: [new File(["x"], "intyg.jpg", { type: "image/jpeg" })],
    },
  });
  await screen.findByText("Fotot är uppladdat.");
};

export const tickAttestation = () =>
  fireEvent.click(
    screen.getByRole("checkbox", { name: /stämmer med pappersintyget/ }),
  );

/** A Papper registration's photo and tick, as a member gives them */
export const attachCertificatePhoto = async () => {
  await chooseCertificatePhoto();
  tickAttestation();
};
