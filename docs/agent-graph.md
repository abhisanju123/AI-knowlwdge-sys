# Agent graph

Generated from the compiled LangGraph by `npm run agent:diagram`. Do not edit by hand:
a test fails when this file differs from the code.

```mermaid
%%{init: {'flowchart': {'curve': 'linear'}}}%%
graph TD;
	__start__([<p>__start__</p>]):::first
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
	__end__([<p>__end__</p>]):::last
	__start__ --> receive_question;
	final_response --> __end__;
	generate_answer --> validate_citations;
	receive_question --> route_question;
	refuse --> final_response;
	search_again --> check_content;
	search_knowledge --> check_content;
	route_question -. &nbsp;searchable&nbsp; .-> search_knowledge;
	route_question -. &nbsp;not_a_question&nbsp; .-> refuse;
	check_content -. &nbsp;sufficient&nbsp; .-> generate_answer;
	check_content -. &nbsp;insufficient_rewrite_once&nbsp; .-> rewrite_query;
	check_content -. &nbsp;weak_after_rewrite&nbsp; .-> generate_answer;
	check_content -. &nbsp;nothing_found&nbsp; .-> refuse;
	rewrite_query -. &nbsp;rewritten&nbsp; .-> search_again;
	rewrite_query -. &nbsp;unchanged&nbsp; .-> check_content;
	validate_citations -. &nbsp;valid&nbsp; .-> final_response;
	validate_citations -. &nbsp;invalid&nbsp; .-> refuse;
	classDef default fill:#f2f0ff,line-height:1.2;
	classDef first fill-opacity:0;
	classDef last fill:#bfb6fc;
```
