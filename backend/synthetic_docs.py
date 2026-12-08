"""
Four synthetic freight-document scenarios with realistic noise.

Each scenario returns:
  text       : the raw document as a single string (what the LLM sees)
  stop_ids   : the geography.py stop IDs the load visits
  scenario   : short tag used for display
"""

from __future__ import annotations


SCENARIOS = {}


SCENARIOS["pharma_cold_chain"] = {
    "scenario": "pharma_cold_chain",
    "title": "Pharma Cold-Chain Distribution - Load Tender #LT-20260420-117",
    "stop_ids": ["DEPOT", "PHARM_OAKPARK", "PHARM_NAPER", "PHARM_SCHAUM", "PHARM_TINLEY"],
    "text": """\
LOAD TENDER - MediCold Logistics, Inc.
Tender #: LT-20260420-117     Carrier: Heartland Temp-Controlled Freight
Shipper: NorthStar Pharma Distribution      Origin: Chicago Freight Hub (Bedford Park)

Commodity: Temperature-sensitive pharmaceutical products (Rx, Sch III-V).
Set temperature: 2C to 8C (36-46F). Maximum excursion above 8C: 15 minutes
cumulative over the life of the load. Continuous monitoring every 60 seconds via
Sensitech TT4 logger (device ID on BOL). Any excursion >30 min = load
condemnation; full product value recoverable from carrier per MSA 4.2.

KEEP FROM FREEZING: Do not allow product to fall below 2C at any time. Use
heated reefer if ambient drops below 20F during transit.

STOPS / DELIVERIES:
  1. Oak Park Hospital Pharmacy (PHARM_OAKPARK)
     MABD: 04/21/2026 by 10:00 CT. Dock #4, dock height 48".
     Appt required, call 24hr ahead (708-555-0141).
     Load: 2 pallets / 32 cuft / 1,850 lb (vaccines + specialty meds).
  2. Naperville Regional Pharmacy (PHARM_NAPER)
     MABD: 04/21/2026 by 14:00 CT. Receiving 09:00-15:00 M-F.
     Load: 3 pallets / 45 cuft / 2,700 lb (Rx replenishment).
  3. Schaumburg Specialty Pharmacy (PHARM_SCHAUM)
     MABD: 04/21/2026 by 16:30 CT. Inside delivery to back cooler.
     Load: 2 pallets / 30 cuft / 2,100 lb (specialty cold-chain).
  4. Tinley Park Clinic Pharmacy (PHARM_TINLEY)
     MABD: 04/21/2026 by 18:00 CT. Liftgate NOT required (raised dock).
     Load: 1 pallet / 18 cuft / 950 lb (clinic order).

Driver Requirements: HDQ HOS clean, Hazmat endorsement not required, must have
pharmaceutical-handling certification current within 12 months. ELD required
per 49 CFR Part 395. Driver must present T&H logger reading at each stop.

Chargebacks (per MediCold Carrier Agreement v3.1):
  - Late delivery (past MABD): $250 per hour, max $2,000/stop
  - Temperature excursion >8C: full product value (est. $185,000 this load)
  - Missed appointment: $500 + reschedule fees
  - Early arrival >2hr: load refusal, redelivery at carrier cost

Load Value: $185,000 USD. Total weight: 18,400 lbs. Equipment: 53' reefer,
continuous air circulation, data logger required.
""",
}


SCENARIOS["retail_replenishment"] = {
    "scenario": "retail_replenishment",
    "title": "Retail Replenishment - MegaMart Load Tender 204 #8821443",
    "stop_ids": ["DEPOT", "DC_BOLING", "DC_JOLIET", "DC_AURORA",
                 "RETAIL_OAK", "RETAIL_EVAN"],
    "text": """\
EDI 204 Motor Carrier Load Tender (printout, for reference)
Tender #: 8821443    Retailer: MegaMart Corp    Shipper: BrandCo Consumer Goods

Pickup: Chicago Freight Hub (Bedford Park), 04/20/2026 14:00 CT.

DELIVERY SCHEDULE:
  Stop 1: MegaMart DC Bolingbrook (DC_BOLING)
          MABD 04/21 by 07:00. Dock appt: 06:30-07:30. MegaMart OTIF compliance
          required; failure = OTIF chargeback per Supplier Agreement Exhibit 4.
          Chargeback rate: 3% of invoice for late, 5% for wrong-quantity.
          Load: 5 pallets / 620 cuft / 9,400 lb (mixed HBA + consumables).
  Stop 2: PriceRite DC Joliet (DC_JOLIET)
          Must arrive by 0900 04/21/26. Dock 12, receiving 07:00-15:00.
          Load: 6 pallets / 700 cuft / 10,200 lb (grocery dry).
  Stop 3: StockCo DC Aurora (DC_AURORA)
          HARD CUTOFF 04/20/2026 17:00 CT - receiving crew shift ends at 17:00
          and this account does not get after-hours drop-trailer access; miss
          it and the load reroutes to tomorrow's 3rd-shift window. Missed-
          cutoff chargeback: $300/hr, cap $2,000 (covers next-day rebooking).
          LUMPER REQUIRED - $185 cash or Comdata at dock. Lumper phone:
          630-555-2290, budget ~45 min wait.
          Load: 8 pallets / 950 cuft / 13,800 lb (general merchandise, bulky).
  Stop 4: Oakbrook Retail Plaza (RETAIL_OAK)
          MABD 4/21 by 2pm. LIFTGATE REQUIRED (ground-level loading only, no
          dock). Inside delivery to sales floor. Sort & segregate required by
          SKU per receiver spec sheet. Add 30 min dwell.
          Load: 3 pallets / 340 cuft / 4,100 lb (apparel + hardgoods).
  Stop 5: Evanston Urban Store (RETAIL_EVAN)
          MABD 4/21/26 by 16:00. ATTN: 53' trailers cannot make turn onto
          Maple Ave - must use 26' box truck or smaller. Evanston urban
          delivery curfew 22:00-06:00 (no trucks in residential zone).
          Liftgate required, inside delivery.
          Load: 2 pallets / 240 cuft / 3,700 lb (urban-store replenishment).

Driver Notes: HOS remaining must be >=10hr at start. ELD required. Driver
should call MegaMart DC 30min out. Note MegaMart's OTIF program docks suppliers
for late deliveries even when carrier delay is the cause.

DISPATCH NOTE: StockCo Aurora's 17:00 same-day cutoff is the binding
constraint on this run - the shortest overall loop naturally reaches Aurora
after Joliet, well past 17:00, and eats the rebooking fee instead. Hitting
Aurora's cutoff means detouring there early in the run at the cost of extra
miles on the rest of the loop. Dispatcher's call based on account SLA versus
the OTIF exposure sitting on the rest of this manifest.

Equipment: Dry van OK for DC stops but RETAIL_EVAN requires smaller vehicle.
Consider split: 53' for DCs, 26' box for Evanston. Total weight 41,200 lbs.
""",
}


SCENARIOS["hazmat_distribution"] = {
    "scenario": "hazmat_distribution",
    "title": "Hazmat Industrial Distribution - BOL #BL-88204",
    "stop_ids": ["DEPOT", "IND_GARY", "IND_CICERO"],
    "text": """\
BILL OF LADING - BL-88204
Shipper: Midwest Industrial Chemicals, LLC
Carrier: HazLine Transport Inc. (Hazmat Certified)

HAZMAT CLASSIFICATION:
  UN1824, Sodium Hydroxide Solution, Class 8 (Corrosive), PG II
  UN1993, Flammable Liquid N.O.S., Class 3, PG II
  Total hazmat weight: 22,400 lb. Placards required: CORROSIVE, FLAMMABLE.

ROUTING RESTRICTIONS (49 CFR 397.67 and local):
  - PROHIBITED: I-90/94 Kennedy Expressway through downtown Chicago Loop
  - PROHIBITED: All City of Chicago tunnels (Kennedy/Dan Ryan tunnel sections)
  - PROHIBITED: Residential zones within City of Chicago
  - AVOID: All stops flagged hazmat_prohibited in routing system

DELIVERIES:
  1. Gary Industrial - Steel Plant (IND_GARY)
     Delivery window: 04/21/2026 08:00-16:00. No MABD hard deadline but
     penalty applies after 16:00 ($150/hr demurrage).
     Dock 7 for corrosives, Dock 3 for flammables (two-stop drop at same site).
     Load: 6 pallets / 560 cuft / 14,800 lb (UN1824 sodium hydroxide drums).
  2. Cicero Chemical Facility (IND_CICERO)
     MABD: 04/22/2026 by 12:00 CT. 24hr notice required.
     Load: 4 pallets / 380 cuft / 7,600 lb (UN1993 flammable liquid drums).

DRIVER REQUIREMENTS:
  Hazmat endorsement (CDL-H) current within 3 years, security background
  check per 49 CFR 1572, safety training current within 12 months.
  HOS compliance mandatory - no exemptions for hazmat loads.
  GVW per vehicle may not exceed 80,000 lb including hazmat load.

EQUIPMENT: Hazmat-certified tractor-trailer, placard holders, emergency
response information kit per 49 CFR 172.600 subpart G, spill containment.

Empty miles note: Plan a clean lane out of Gary avoiding backtracking through
Cicero area. Do not repeat zone visits - empty mileage review enforced.
""",
}


SCENARIOS["regional_dc_pool"] = {
    "scenario": "regional_dc_pool",
    "title": "Regional Pool Distribution - Multi-DC Load Tender #LT-20260420-334",
    "stop_ids": ["DEPOT", "DC_BOLING", "DC_JOLIET", "DC_AURORA", "DC_ELK"],
    "text": """\
LOAD TENDER - Heartland Pool Distribution Network
Tender #: LT-20260420-334     Carrier: Consolidated Freight Services (CNSO)
Shipper: Multi-account regional pool run (4 retailer DCs, same truck)
Origin: Chicago Freight Hub (Bedford Park), depart 04/20/2026 14:00 CT.

ROUTE TYPE: Same-day dry-van pool distribution. General merchandise / grocery
dry goods only - no temperature control, no hazmat, no liftgate/ground-level
stops. Standard 48in dock at every stop.

STOPS:
  1. MegaMart DC - Bolingbrook (DC_BOLING)
     MABD 04/20/2026 by 19:00 CT. Receiving 06:00-21:00, no fixed appt.
     Late chargeback per supplier agreement: $50/hr, cap $300.
     Load: 6 pallets / 720 cuft / 9,600 lb (dry grocery, bulky consumables).
  2. PriceRite DC - Joliet (DC_JOLIET)
     MABD 4/20 by 18:30 CT. Dock 9, no appt required.
     Late chargeback: $60/hr, cap $400.
     Load: 5 pallets / 600 cuft / 8,200 lb (dry goods restock).
  3. StockCo DC - Aurora (DC_AURORA)
     HARD CUTOFF 04/20/2026 15:15 CT - facility begins a full inventory
     cycle count at 15:30 and will not receive freight again until
     tomorrow's count clears (next-day redelivery + dock rebooking if
     missed). LUMPER REQUIRED at receiving - $165 cash/Comdata, budget
     ~35 min wait. Late chargeback if missed: $300/hr, cap $2,500 (covers
     next-day redelivery + dock rebooking).
     Load: 6 pallets / 700 cuft / 9,100 lb (general merchandise, bulky).
  4. NorthStar DC - Elk Grove Village (DC_ELK)
     MABD 04/20/26 by 19:30 CT. Receiving 07:00-20:00.
     Late chargeback: $50/hr, cap $300.
     Load: 5 pallets / 580 cuft / 7,300 lb (dry goods restock).

DRIVER REQUIREMENTS: Standard HOS applies (11hr driving / 14hr on-duty), ELD
required per 49 CFR Part 395. No special endorsements - ambient dry freight
only, all stops have standard dock access.

DISPATCH NOTE: StockCo Aurora's 15:15 cutoff is the binding constraint on this
run - sequence the route to hit Aurora first if the chargeback exposure
matters more than total miles; the shortest overall tour visits Aurora third
and eats the redelivery fee instead. Dispatcher's call based on account SLA.

Total weight: 34,200 lbs. Total pallets: 22. Total cube: 2,600 cuft.
""",
}


SCENARIOS["furniture_cubeout_urban"] = {
    "scenario": "furniture_cubeout_urban",
    "title": "Furniture E-Commerce Last-Mile - Load Tender #LT-20260422-552",
    "stop_ids": ["DEPOT", "DC_ELK", "RES_LINCOLN"],
    "text": """\
LOAD TENDER - ComfortHome Direct (mattress-in-a-box + sofa e-commerce)
Tender #: LT-20260422-552     Carrier: Heartland Final-Mile Solutions
Shipper: ComfortHome Direct Fulfillment      Origin: Chicago Freight Hub (Bedford Park)
Depart: 04/22/2026 14:00 CT.

COMMODITY: Boxed bedroom/living-room furniture. No hazmat, no temperature
control. NOTE: this freight is very low-density ("cubes out" before it
"weighs out") - queen/king mattress cartons and sofa-in-a-box cartons occupy
far more trailer volume per pound than typical palletized dry goods. Dispatch
must size equipment on CUBE, not just pallet count or weight.

STOPS:
  1. NorthStar DC - Elk Grove Village (DC_ELK)
     Cross-dock restock of bed-frame hardware kits and accessory boxes
     (dense, palletized). MABD 04/22/2026 by 19:00 CT. Receiving 07:00-20:00.
     Dock 48in, no appt required.
     Load: 6 pallets / 380 cuft / 5,200 lb (boxed hardware, dense).
  2. Lincoln Park Residential Delivery (RES_LINCOLN)
     White-glove home delivery: 1 king mattress-in-a-box + 1 sectional sofa
     (3 cartons) + 1 bed frame carton. MABD 04/22/2026 by 21:00 CT.
     LIFTGATE REQUIRED (ground-level threshold drop, no dock, customer not
     obligated to carry cartons inside). Add 20 min dwell for signature +
     photo proof of delivery.
     ACCESS NOTE: Cleveland Ave is a narrow one-way residential street with a
     posted 26 ft vehicle length limit (Chicago residential loading zone
     restriction); no legal on-street stopping for a 53' tractor-trailer -
     nearest legal 53' staging is 4 blocks away with no realistic hand-truck
     relay distance for mattress/sofa cartons.
     Load: 4 pallets (loosely stacked oversized cartons) / 1,450 cuft /
     1,800 lb (mattress + sofa cartons, very low density).

DRIVER REQUIREMENTS: Standard HOS applies (11hr driving / 14hr on-duty), ELD
required per 49 CFR Part 395. No hazmat or cold-chain endorsements needed.

DISPATCH NOTE: Total load is only 10 pallets / 7,000 lb combined - well
within any single trailer's weight and pallet-count rating. The binding
constraint is cubic volume (1,830 cuft total) combined with the Cleveland Ave
vehicle-length restriction at the residential stop. Confirm equipment can
physically hold the freight AND legally reach the residential address before
dispatching.

Total weight: 7,000 lbs. Total pallets: 10. Total cube: 1,830 cuft.
""",
}


SCENARIOS["specialty_hazmat_loop_conflict"] = {
    "scenario": "specialty_hazmat_loop_conflict",
    "title": "Specialty Coatings Distribution - BOL #BL-90417",
    "stop_ids": ["DEPOT", "RETAIL_LOOP", "DC_JOLIET"],
    "text": """\
BILL OF LADING - BL-90417
Shipper: Prairie Coatings & Solvents Co.
Carrier: Heartland General Freight (non-hazmat-certified tractor on file)
Origin: Chicago Freight Hub (Bedford Park), depart 04/23/2026 07:00 CT.

HAZMAT CLASSIFICATION:
  UN1263, Paint (Flammable Liquid), Class 3, PG III.
  UN1950, Aerosols (spray sealant/topcoat), Class 2.1, PG N/A.
  Total hazmat weight: 3,100 lb. Placards required: FLAMMABLE.

ROUTING RESTRICTIONS (49 CFR 397.67 and City of Chicago hazmat ordinance):
  - PROHIBITED: All stops flagged hazmat_prohibited in routing system,
    including the Downtown Loop retail corridor (noise-curfew + hazmat
    exclusion zone per city ordinance).
  - AVOID: Kennedy/Dan Ryan tunnel sections.

DELIVERIES:
  1. Downtown Loop Boutique - "Heritage Hardware & Paint" (RETAIL_LOOP)
     MABD: 04/23/2026 by 11:00 CT. Noise curfew 21:00-06:00 (site notes,
     N/A for this AM delivery). Small-format retail, inside delivery to
     stockroom, no dock (ground-level rollup door).
     Load: 2 pallets / 40 cuft / 1,300 lb (specialty paint + aerosol topcoat,
     UN1263 + UN1950 - customer's single largest paint SKU reorder this
     quarter, expedited for a scheduled contractor pickup at 12:00).
  2. PriceRite DC - Joliet (DC_JOLIET)
     MABD 04/23/2026 by 15:00 CT. Dock 12, receiving 07:00-15:00. Non-hazmat
     portion of the run - general merchandise restock, no restrictions.
     Load: 5 pallets / 610 cuft / 8,900 lb (general merchandise, dry).

DRIVER REQUIREMENTS: Hazmat endorsement (CDL-H) required for the UN1263/
UN1950 portion of this load per 49 CFR 172. HOS compliance mandatory.

DISPATCH NOTE: RETAIL_LOOP is a mandatory, already-invoiced stop (customer's
paint reorder, contractor pickup scheduled) but sits inside the city's
hazmat-exclusion zone. This BOL combines a hazmat-restricted stop with a
non-hazmat DC stop on the same trailer - do not silently drop the Loop stop
to "solve" the routing conflict; flag it for a load-planning decision
(split shipment onto a second, compliant run, or seek a documented
municipal hazmat routing variance) instead.

Total weight: 10,200 lbs. Total pallets: 7. Total cube: 650 cuft.
""",
}


SCENARIOS["citywide_consolidation_run"] = {
    "scenario": "citywide_consolidation_run",
    "title": "Citywide Multi-Account Consolidation - Load Tender #LT-20260420-560",
    "stop_ids": ["DEPOT", "RETAIL_LOOP", "DC_BOLING", "DC_JOLIET", "DC_AURORA",
                 "DC_ELK", "RETAIL_OAK", "RETAIL_EVAN", "IND_GARY", "IND_CICERO"],
    "text": """\
LOAD TENDER - Heartland Pool Consolidators (3PL)
Tender #: LT-20260420-560     Carrier: Crossroads Metro Carriers
Shipper: nine-account metro pool run (single trailer, multiple shippers)
Origin: Chicago Freight Hub (Bedford Park), depart 04/20/2026 14:00 CT.

ROUTE TYPE: Multi-account pool consolidation. Nine small-to-mid volume
accounts combined onto one 53'-class trailer instead of dispatching nine
separate partial-load trucks - standard practice for accounts too small to
justify a dedicated linehaul. Dry ambient general merchandise only across
every stop: no temperature control, no hazmat, no cold-chain. Keeping the
manifest to common-equipment freight means any dry-van-class unit in the
yard (standard dry van, reefer running empty-cold-off, liftgate box, or a
hazmat-certified tractor between hazmat loads) can run this route, which is
the point - it maximizes which truck dispatch can assign on short notice.

STOPS (9 deliveries):
  1. Downtown Loop Boutique - "Heritage Hardware & Paint" (RETAIL_LOOP)
     Dock appt required: 15:00-17:00 CT, ground-level rollup door, no dock.
     Must clear before the city's 21:00 hazmat/noise corridor curfew even
     though this load carries no hazmat - dispatch prefers an afternoon slot
     here regardless. MABD 04/20/2026 by 17:00 CT.
     Load: 1 pallet / 110 cuft / 1,200 lb (small-format retail restock).
  2. MegaMart DC - Bolingbrook (DC_BOLING)
     MABD 04/20/2026 by 19:00 CT. Receiving 06:00-21:00, no fixed appt.
     Late chargeback: $55/hr, cap $350.
     Load: 3 pallets / 360 cuft / 4,200 lb (dry grocery restock).
  3. PriceRite DC - Joliet (DC_JOLIET)
     MABD 4/20 by 18:30 CT. Dock 9, no appt required.
     Late chargeback: $60/hr, cap $400.
     Load: 2 pallets / 260 cuft / 3,100 lb (dry goods restock).
  4. StockCo DC - Aurora (DC_AURORA)
     MABD 04/20/2026 by 18:00 CT. LUMPER REQUIRED at receiving - $150
     cash/Comdata, budget ~40 min wait.
     Late chargeback: $70/hr, cap $500.
     Load: 3 pallets / 340 cuft / 4,000 lb (general merchandise, bulky).
  5. NorthStar DC - Elk Grove Village (DC_ELK)
     MABD 04/20/26 by 20:00 CT. Receiving 07:00-21:00.
     Late chargeback: $50/hr, cap $300.
     Load: 2 pallets / 250 cuft / 2,900 lb (dry goods restock).
  6. Oakbrook Retail Plaza (RETAIL_OAK)
     MABD 4/20 by 19:30 CT. Standard dock, no special handling.
     Late chargeback: $80/hr, cap $450.
     Load: 2 pallets / 230 cuft / 2,500 lb (mixed hardgoods restock).
  7. Evanston Urban Store (RETAIL_EVAN)
     MABD 4/20/26 by 20:30 CT. Standard dock access this account (no
     liftgate on file for this SKU mix - cartons only, hand-truckable).
     Late chargeback: $80/hr, cap $450.
     Load: 2 pallets / 220 cuft / 2,400 lb (urban-store replenishment).
  8. Gary Industrial - Steel Plant (IND_GARY)
     Next-morning receiving window. MABD 04/21/2026 by 08:00 CT.
     Late chargeback: $40/hr, cap $250.
     Load: 3 pallets / 320 cuft / 5,300 lb (packaging + MRO supplies).
  9. Cicero Chemical Facility (IND_CICERO)
     Non-hazmat portion of this facility's intake - general facility
     supplies only, no chemical/hazmat freight on this tender. MABD
     04/21/2026 by 09:00 CT.
     Late chargeback: $40/hr, cap $250.
     Load: 3 pallets / 310 cuft / 5,100 lb (facility supplies, dry).

DRIVER REQUIREMENTS: Standard HOS applies (11hr driving / 14hr on-duty), ELD
required per 49 CFR Part 395. This tender spans two calendar days by design -
after the evening DC/retail cluster (stops 1-7), the driver takes the
federally required 10-hour off-duty break before the two next-morning
industrial stops (8-9). No hazmat or cold-chain endorsements needed anywhere
on this manifest.

DISPATCH NOTE: This is a consolidation run, not a single-shipper dedicated
truck - nine unrelated accounts share one trailer purely to avoid running
nine half-empty trucks across the same metro area in one day. Because every
stop is common dry freight, equipment assignment is flexible: dispatch
should pick whichever dry-van-capable unit is cheapest/greenest to run once
loaded, not a fixed truck type. Sequencing is not fixed by this tender -
Loop must clear its 15:00-17:00 window, the Aurora lumper adds a predictable
40-minute dock delay, and the two Gary/Cicero stops cannot be reached until
after the mandatory overnight break.

Total weight: 30,700 lbs. Total pallets: 21. Total cube: 2,400 cuft.
""",
}


def list_scenarios():
    return [{"id": k, "title": v["title"], "scenario": v["scenario"]}
            for k, v in SCENARIOS.items()]


def get_scenario(scenario_id):
    return SCENARIOS.get(scenario_id)
