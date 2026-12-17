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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| owner + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| owner + buyer_member | ✓ | ✓ | ✓ | – | ✓ | ✓ | ✓ | – |
| caretaker + buyer_member | ✓ | ✓ | ✓ | – | ✓ | ✓ | ✓ | – |
| handlaggare + buyer_member | ✓ | ✓ | ✓ | – | ✓ | ✓ | ✓ | – |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| owner + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| buyer_member + rapport | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| owner + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| owner + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| buyer_member + rapport | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| owner + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| buyer_member + rapport | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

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
| buyer_member | – | – | – | – | ✓ | ✓ | ✓ | ✓ |
| rapport | – | – | – | – | – | – | – | – |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| owner + buyer_member | ✓ | – | ✓ | – | ✓ | – | ✓ | – |
| caretaker + buyer_member | ✓ | – | ✓ | – | ✓ | – | ✓ | – |
| handlaggare + buyer_member | ✓ | – | ✓ | – | ✓ | – | ✓ | – |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| owner + buyer_member | ✓ | – | ✓ | – | ✓ | – | ✓ | – |
| caretaker + buyer_member | ✓ | – | ✓ | – | ✓ | – | ✓ | – |
| handlaggare + buyer_member | ✓ | – | ✓ | – | ✓ | – | ✓ | – |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| owner + buyer_member | ✓ | – | ✓ | – | ✓ | – | ✓ | – |
| caretaker + buyer_member | ✓ | – | ✓ | – | ✓ | – | ✓ | – |
| handlaggare + buyer_member | ✓ | – | ✓ | – | ✓ | – | ✓ | – |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| manager_current + manager_origin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| manager_origin + owner | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| manager_origin + caretaker | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| manager_origin + handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| manager_origin + buyer_member | – | – | – | – | ✓ | ✓ | ✓ | ✓ |
| manager_origin + rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| owner + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| owner + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| buyer_member + rapport | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| owner + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| buyer_member + rapport | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| owner + actor | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| caretaker + actor | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor + handlaggare | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| actor + buyer_member | – | – | – | – | ✓ | ✓ | ✓ | ✓ |
| buyer_member + rapport | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| owner + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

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
| buyer_member | – | – | – | – | – | – | – | – |
| rapport | – | – | – | – | – | – | – | – |
| owner + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| caretaker + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| handlaggare + buyer_member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
