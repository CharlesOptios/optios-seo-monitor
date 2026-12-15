# Optios SEO-monitor

Elke zondagmiddag meet deze repository automatisch de belangrijkste pagina's van [optios.net](https://www.optios.net) met Google Lighthouse (dezelfde motor als pagespeed.web.dev). Er is geen API-sleutel en geen Google Cloud voor nodig.

## Hoe het werkt

1. **Zondag 14:00 (Brussel):** de wekelijkse analyse (een geplande taak in Claude) start deze workflow via "Run workflow" en wacht tot de meting klaar is (ongeveer 15 minuten). GitHub Actions draait dan `scripts/run-lighthouse.mjs`. De geplande run van zondag 12:00 blijft als reserve: GitHub start die vaak pas maandagnacht, en hij meet alleen als er voor die zondag nog geen meting is.
2. Elke pagina uit `config/pages.json` wordt gemeten op **mobiel** en **desktop**, telkens 3 keer. De mediaan wordt bewaard, omdat Lighthouse-scores van nature wat schommelen.
3. De resultaten komen in de map `data/`:
   - `data/history.csv`: één rij per pagina per apparaat per week. Deze wordt ingelezen in Google Sheets en Looker Studio.
   - `data/latest.json`: alle details van de laatste meting (SEO-problemen, toegankelijkheid, grootste snelheidswinsten)
   - `data/runs/<datum>.json`: dezelfde details, per week bewaard

## Pagina's aanpassen

Pas `config/pages.json` aan (label + url). Na het opslaan start er automatisch een nieuwe meting.

## Handmatig een meting starten

Ga naar het tabblad **Actions**, kies **Wekelijkse SEO-meting** en klik op **Run workflow**.

## Kolommen in `history.csv`

| kolom | betekenis |
|---|---|
| datum, week | meetdatum (Brussel) en ISO-week |
| pagina, url, apparaat | welke pagina, op mobiel of desktop |
| performance, accessibility, best_practices, seo | Lighthouse-scores (0-100) |
| lcp_ms, fcp_ms, tbt_ms, speed_index_ms | laadtijden in milliseconden |
| cls | Cumulative Layout Shift (hoe veel de pagina verspringt; lager is beter) |
| seo_problemen, toegankelijkheid_problemen | aantal gevonden problemen |
| status | `ok` of de foutmelding |
| seo_problemen_lijst | welke SEO-controles faalden |

## Veiligheid

Deze repository bevat geen wachtwoorden, sleutels of klantgegevens. De workflow bezoekt optios.net als een gewone bezoeker. Iedereen kan de scores bekijken, maar alleen de eigenaar kan iets wijzigen.
