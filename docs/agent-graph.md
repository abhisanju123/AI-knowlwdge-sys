# Agent graph

Generated from the compiled LangGraph by `npm run agent:diagram`. Do not edit the diagram by hand:
a test fails when this file differs from the code.

![Agent graph](agent-graph.svg)

```mermaid
%%{init: {'flowchart': {'curve': 'linear'}}}%%
graph TD;
	__start__([__start__]):::first
	receive_question(receive_question)
	route_question(route_question)
	search_knowledge(search_knowledge)
	check_content(check_content)
	rewrite_query(rewrite_query)
	search_again(search_again)
	generate_answer(generate_answer)
	validate_citations(validate_citations)
	refuse(refuse)
	final_response(final_response)
	__end__([__end__]):::last
	__start__ --> receive_question;
	final_response --> __end__;
	generate_answer --> validate_citations;
	receive_question --> route_question;
	refuse --> final_response;
	search_again --> check_content;
	search_knowledge --> check_content;
	route_question -.  searchable  .-> search_knowledge;
	route_question -.  not_a_question  .-> refuse;
	check_content -.  sufficient  .-> generate_answer;
	check_content -.  insufficient_rewrite_once  .-> rewrite_query;
	check_content -.  weak_after_rewrite  .-> generate_answer;
	check_content -.  nothing_found  .-> refuse;
	rewrite_query -.  rewritten  .-> search_again;
	rewrite_query -.  unchanged  .-> check_content;
	validate_citations -.  valid  .-> final_response;
	validate_citations -.  invalid  .-> refuse;
	classDef default fill:#f2f0ff;
	classDef first fill-opacity:0;
	classDef last fill:#bfb6fc;
```
