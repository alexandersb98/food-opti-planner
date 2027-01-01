# Trial of Jev on 60 Swedish food names

Before food labels are built: does Jev understand short Swedish food names?

1. Open `foods.csv` in Excel. Fill in both empty columns for every food:
   - `spice`: `yes` or `no`. Is it a spice, a herb or a spice mix used for
     seasoning?
   - `kind`: one of these four.
     - `base`: raw or barely processed, used for cooking.
     - `component`: prepared, and usually combined with other things to make a
       meal, such as boiled rice.
     - `dish`: a meal on its own.
     - `neither`: none of these, such as sweets, snacks or drinks.

   The columns are separated by semicolons, which is what Swedish Excel
   expects. If everything shows up in one column, use Data > From Text/CSV
   instead of opening the file directly. Save as CSV; semicolons and commas
   are both read.

2. In the repository root, with `pip install -e ".[server]"` done:

   ```bash
   JEV_API_KEY=your-key python scripts/try_jev.py run --out report.md
   ```

   In PowerShell, set the key first: `$env:JEV_API_KEY = "your-key"`.

3. Read `report.md`. The raw answers are in `report.json`.

This makes 240 real requests to Jev. To cost them at another price than $0.042
per million input tokens, add `--price`.

`python scripts/try_jev.py pick` writes `foods.csv` again. It refuses once you
have filled in any mark.
