# Behörighetsmatris för skrivningar på individ

Genererad av `python -m utils.individual_policy` ur `POLICY` i `app/utils/individual_policy.py`. Ändra inte för hand.

## EditDescription

Fält: `name`, `color`, `color_note`, `eye_color`, `claw_color`, `belly_color`, `hair_notes`, `rex`, `notes`, `foot_ring`, `castration_date`, `is_active`, `has_photo`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## ChangeSex

Fält: `sex`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | ✓ | ✓ | – | – | – | – | – |
| caretaker | ✓ | ✓ | ✓ | – | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | ✓ | ✓ | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + corrector | ✓ | ✓ | ✓ | – | ✓ | ✓ | ✓ | – |
| caretaker + corrector | ✓ | ✓ | ✓ | – | ✓ | ✓ | ✓ | – |
| handlaggare + corrector | ✓ | ✓ | ✓ | – | ✓ | ✓ | ✓ | – |

## RecordDeath

Fält: `death_date`, `death_note`, `butchered`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| rapport + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## ClearFields

Fält: `death_date`, `death_note`, `butchered`, `castration_date`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## SetMeasurements

Fält: `weights`, `bodyfat`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| rapport + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## RecordAttestation

Fält: `herd`, `yearly_report_date`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| rapport + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## TransferIndividual

Fält: `herd`, `selling_date`, `reason`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |

## AssignPaperCertificate

Fält: `certificate`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | – | ✓ | – | – | – | – | – |
| caretaker | ✓ | – | ✓ | – | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | – | ✓ | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + corrector | ✓ | – | ✓ | – | ✓ | – | ✓ | – |
| caretaker + corrector | ✓ | – | ✓ | – | ✓ | – | ✓ | – |
| handlaggare + corrector | ✓ | – | ✓ | – | ✓ | – | ✓ | – |

## RenameIndividual

Fält: `number`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | – | ✓ | – | – | – | – | – |
| caretaker | ✓ | – | ✓ | – | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | – | ✓ | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## MoveToLitter

Fält: `breeding`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | – | ✓ | – | – | – | – | – |
| caretaker | ✓ | – | ✓ | – | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | – | ✓ | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + corrector | ✓ | – | ✓ | – | ✓ | – | ✓ | – |
| caretaker + corrector | ✓ | – | ✓ | – | ✓ | – | ✓ | – |
| handlaggare + corrector | ✓ | – | ✓ | – | ✓ | – | ✓ | – |

## ChangeOriginHerd

Fält: `origin_herd`, `reason`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | – | – | – | – | – | – | – | – |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | – | – | – | – | – | – | – | – |
| caretaker | – | – | – | – | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| manager_current + manager_origin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin + owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| manager_origin + caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| manager_origin + handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| manager_origin + rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| manager_origin + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## IssueDigitalCertificate

Fält: `digital_certificate`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## GenebankCorrection

Fält: `herd`, `origin_herd`, `reason`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | – | – | – | – | – | – | – | – |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | – | – | – | – | – | – | – | – |
| caretaker | – | – | – | – | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |

## RegisterLitter

Fält: `litter`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| rapport + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## ConfirmLitterSize

Fält: `litter_size6w`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| rapport + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## Undo

Fält: `undo`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | – | – | – | – | – | – | – | – |
| caretaker | – | – | – | – | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | – | – | – | – | – | – | – | – |
| rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + actor | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker + actor | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor + handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| rapport + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## UndoRegistration

Fält: `registration`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## CorrectRegistration

Fält: `registration`

| Roll | ocertifierad | certifierad | ocertifierad, såld | certifierad, såld | ocertifierad, GX1/MX1 | certifierad, GX1/MX1 | ocertifierad, såld, GX1/MX1 | certifierad, såld, GX1/MX1 |
|---|---|---|---|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_current | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin | – | – | – | – | – | – | – | – |
| owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor | – | – | – | – | – | – | – | – |
| handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| corrector | – | – | – | – | – | – | – | – |
| owner + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + corrector | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
