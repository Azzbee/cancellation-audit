# La résiliation a-t-elle pris effet à la date annoncée ?

**Adam Labs · Contrôle indépendant des résiliations**

Votre agent IA annonce une fin d’abonnement au 10 décembre. La conversation est close. Une nouvelle période payante commence pourtant le 10 décembre. Comment repérer ce cas sans transmettre les conversations de vos clients ?

[Télécharger le contrôle hors ligne](https://github.com/Azzbee/cancellation-audit/raw/refs/heads/main/Adam-Labs-Audit.html) · [Offre en français (PDF)](commercial/offer-fr.pdf) · [Documentation en anglais](README.md)

Enregistrez le fichier HTML puis ouvrez-le dans un navigateur récent avec JavaScript activé. L’interface est en anglais. Le contrôle fonctionne hors ligne, sans compte, sans installation et sans clé API.

## Essai sur huit cas fictifs

1. Sélectionnez **Flagged**. Trois écarts apparaissent. La ligne 01 concerne une nouvelle période payante, la ligne 03 une date de fin erronée et la ligne 05 un abonnement toujours actif.
2. Passez à **Corrected example**. Quatre fins correspondent aux dates annoncées. Deux échéances sont encore à venir et deux dossiers demandent un examen. Modifier des données fictives ne démontre ni remboursement ni économie réelle.
3. **Counts only** exporte les totaux. Conservez le détail de **Report JSON** dans votre environnement.

## Pour vos propres dossiers

Le support consigne d’abord les confirmations explicites et leurs dates, sans consulter les résultats de facturation. L’équipe facturation vérifie ensuite les abonnements, les périodes payées et les éventuelles instructions ultérieures. Un abonnement actif jusqu’à sa date de fin prévue peut être normal. Une dernière facture de consommation ne suffit pas à démontrer un renouvellement.

Dans **Check local files**, choisissez les deux CSV pseudonymisés. Saisissez le nombre de confirmations établi indépendamment et la date du contrôle en UTC. Les [deux](demo/promises.csv) [exemples](demo/billing.csv) utilisent 8 dossiers et `2026-12-12T10:00:00Z`. Le contrôle applique une tolérance de 15 minutes. Un écart demande vérification. Il ne prouve pas une faute.

[Format des fichiers](docs/data-contract.md) · [Conversion locale des exports](docs/export-guide.md) · [Seconde vérification](docs/recheck.md)

Les conversations, identifiants, clés et justificatifs restent chez vous. Ne transmettez aucun dossier client par e-mail ou sur GitHub. Le programme ne modifie aucun abonnement et ne déclenche aucun remboursement.

## Audit indépendant

**1 000 €** pour un parcours Fin et Stripe, jusqu’à 100 confirmations, un rapport initial sous cinq jours ouvrés après accord écrit et réception des éléments validés, puis une seconde vérification des mêmes cas après vos corrections. Suivi optionnel sur accord séparé à 2 000 € par mois, sans reconduction automatique. Fiscalité et modalités précisées au devis.

[Écrire à Adam Zeraiki, Adam Labs](mailto:adamzeraiki+adamlabs@gmail.com?subject=Audit%20de%20r%C3%A9siliation) en indiquant uniquement vos plateformes et le volume approximatif.
