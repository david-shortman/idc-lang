// The programs offered on the page. Each one is run by the real interpreter.
window.IDC_PROGRAMS = [
{ id: 'discount', name: 'A discount', text:
`-- take 5 off a price
declare price as 20.
declare discount as function(p) {
    (p - 5).
}.
displayln evaluate discount(price).
` },
{ id: 'countdown', name: 'A countdown', text:
`declare n as 3.
while n is > 0 then {
    displayln n.
    declare n as (n - 1).
}.
displayln "liftoff".
` },
{ id: 'choice', name: 'Making a choice', text:
`declare ticket as function(age) {
    if age is < 12 or age is > 64 then {
        8.
    } else then {
        14.
    }.
}.
displayln evaluate ticket(10).
displayln evaluate ticket(30).
` },
{ id: 'counter', name: 'Two counters', text:
`declare makeCounter as function() {
    declare count as 0.
    function() {
        change count to_be (count + 1).
        count.
    }.
}.
declare a as evaluate makeCounter().
declare b as evaluate makeCounter().
displayln evaluate a().
displayln evaluate a().
displayln evaluate b().
` },
{ id: 'factorial', name: 'A function that calls itself', text:
`declare fact as function(n) {
    if n is < 2 then {
        1.
    } else then {
        (n * evaluate fact((n - 1))).
    }.
}.
displayln evaluate fact(4).
` },
{ id: 'mistake', name: 'One with a mistake', text:
`declare score as 12.
if score > 10 then {
    displayln "you win".
}.
` },
];
